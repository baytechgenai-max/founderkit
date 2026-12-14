# Interaction review — 2026-12-04

Independent interaction-design pass over the FounderKit view, walked against the code:
`frontend/src/main.ts`, `frontend/src/ui/views/*.ts`, `frontend/src/ui/profiles.ts`,
`frontend/src/ui/components.ts`, `frontend/src/ui/config.ts`, with the backend contracts they
talk to (`backend/src/tools/view.ts`, `backend/src/server.ts`, `backend/src/store.ts`).

## Method and confidence

This is a static, code-path walkthrough: for each flow I traced the DOM, the event handlers,
the state transitions and the server round-trip exactly as they are written, and checked where
focus, scroll, half-typed text and unsaved state end up. I did not run the app in a live MCP
host in this session. Two things therefore carry a "confirm in the host" flag: the exact
browser event ordering when a click follows a blur-triggered re-render (H1), and
screen-reader announcement behavior in a host's sandboxed iframe (M4). Everything else follows
directly from the code.

There are no frontend tests (`frontend/package.json` has `dev`, `build`, `typecheck` only), so
none of the behaviors below have a regression net today. The server-side suites in
`backend/test/` do not touch the view.

Short version: the layout seam is clean and the keyboard tab row is genuinely good. The
problems are all in the editing loop — every committed edit replaces the whole app, the
what-if mode only half-guards writes, and several outcomes are silent when they should speak.

---

## Flows walked

### 1. First open on sample data

**Path.** In a host, the tool result (or the `fk_get_state` fallback after 1.5 s,
`main.ts:456-463`) delivers `data/sample-workspace.json` with `isSample: true`. `accept()`
(`main.ts:40-52`) stores it, `render()` (`main.ts:109-139`) draws the classic profile. The
sample banner (`components.ts:19-21`) says "edits here are a playground. Tell the assistant
your real numbers to replace it, or Start empty". Overview shows four clickable cards
(`overview.ts:72-78`).

**Verdict.** The first screen reads well: the numbers are plausible (Lumen Labs, $1.45M cash,
9% growth, SAFEs), the empty/partial states talk like a careful analyst, and the banner sets
an honest expectation. Two things to watch: "playground" implies edits are throwaway, but they
are saved (finding H3), and the primary learning path offered is the chat, not the fields — the
fields are what makes the product a tool rather than a prompt response.

### 2. Entering real numbers

**Path.** Founder clicks a runway field (`components.ts:12-13`), types, presses Tab or clicks
away. `change` fires (`main.ts:282-370`), the handler writes `numVal` into the workspace,
`render()`s, then `save()` → `call()`, which renders "Saving..." and finally "Saved" plus a
`toolresult` re-render. Runway fields are `main.ts:360-363`; metrics `main.ts:360-363`;
pipeline target `main.ts:356-359`.

**Verdict.** The numbers update, but the loop is hostile to a founder typing six values in a
row: focus is lost after every field (H1), clearing a field commits 0 (M1), and out-of-range
values are only rejected after the local screen has already accepted them (M5). The runway
number is also dead while typing — it only moves on blur, which makes a "what if I cut
payroll" experiment feel like filling a form, not moving a dial.

### 3. Editing a field: save + re-render

**Path.** Traced for a single `cash` edit:
`render()` at `main.ts:325`/`338` → `save()` (`main.ts:80-88`) → `call()` (`main.ts:54-78`) →
`status='Saving...'` + `render()` at `main.ts:61` → server → `status='Saved'`,
`accept(workspace)` → `render()` at `main.ts:51`.
So one edit rebuilds the entire screen three times, recomputing runway/cap table/metrics each
time. The only interaction state that survives is `<details data-keep>` open flags
(`main.ts:122-136`) and the CSV text draft (`main.ts:137-138`).

**Verdict.** Works functionally; loses the founder's place (H1), collapses the monthly-detail
panel (`runway.ts:58` has no `data-keep`, L3), resets horizontal scroll in the wide editors,
and drops anything half-typed in the add-investor inputs (M8). The status line it produces is
12 px muted text in the footer, identical in weight to an error (M4).

### 4. Importing a CSV

**Path.** Open "Import from CSV" (`captable.ts:59-68`, kept open via `data-keep='csv'`), choose
a file (`main.ts:285-297`) or paste into `#csv-text` (draft preserved, `main.ts:277-280`), pick
a mode and click Import (`main.ts:185-209`). Real path calls `fk_import_holders`; the server
returns the import report in the text content and `extra.import`
(`backend/src/tools/view.ts:87-101`).

**Verdict.** The mechanics are solid (BOM/CRLF/Carta headers handled in core, the draft survives
tab switches). Two interaction failures: the default mode is "Replace all" with no
confirmation, and the per-row errors/warnings the server deliberately produces are thrown away
in the real path — the founder sees "Saved" and a cap table missing rows (H4). The demo path
actually reports skipped rows (`main.ts:204`); the real path is worse than the demo.

### 5. Switching tabs, mouse and keyboard

**Path.** Mouse: delegated click on `[data-view]` (`main.ts:148-153`). Keyboard: roving tabindex
(`components.ts:31-38`), ArrowLeft/Right/Home/End with wraparound and focus restore on the new
tab (`main.ts:255-275`). Mouse click on an overview card uses the same handler (`overview.ts:73-77`).

**Verdict.** The keyboard tab row is the best interaction in the app — correct roving tabindex,
`aria-current`, focus moved deliberately. Problems sit around it: cards on the overview are
mouse-only divs (M8), a tab click immediately after editing can be swallowed because the blur
commit re-renders between mousedown and mouseup (H1, confirm in host), a slow save can pull you
back to the previous tab (M2), and the new view keeps the old scroll position with no focus or
heading change (M7).

### 6. Switching layout: classic ↔ briefing

**Path.** One header button cycles profiles (`main.ts:155-165`), labelled with the destination
(`components.ts:41-49`). State is persisted (`config.ts:41-47`), body attributes drive the CSS
(`main.ts:120-121`). Briefing renders a headline + stats from `ViewDefinition.brief` and puts
the full view behind `<details data-keep='full-view'>` (`profiles.ts:27-50`).

**Verdict.** The seam works and the briefing screen is calmer, as intended. The switch itself
is ambiguous: a single button saying "Briefing layout" while you are in classic (and
"Classic layout" once you are in briefing) is easy to misread; with a third profile it becomes a
cycle (M6). The transition is a structural reflow with no scroll reset, and the page identity
changes (company name → view label), which reads as "different app" rather than "different
lens".

### 7. The what-if (draft) banner

**Path.** A model-driven simulation returns `draft: true` (`backend/src/tools/runway.ts:28-30`).
`accept()` sets `draft` (`main.ts:49`) and the banner says "What-if scenario. Nothing here is
saved." (`components.ts:22`). UI edits go through `save()`, which refuses when draft
(`main.ts:82-86`) — but only *after* the handler has already mutated local state and rendered.

**Verdict.** This is the most broken flow in the product (H2). Draft mode has no exit, no
Keep, no Discard; edits visibly change the numbers and are then refused; three actions bypass
the guard entirely (CSV import, add investor, stage change) and each server response clears
`draft` (`main.ts:49`), silently replacing the what-if screen with saved data. From a screen
that says "Nothing here is saved" you can overwrite the real cap table. And because the sample
banner is checked first (`components.ts:18-23`), a draft on sample data shows no draft warning
at all.

---

## Friction, ranked

Each item: evidence (file:line), what it costs the founder, and the fix. "Cost" is written from
the founder's point of view, not the code's.

### HIGH

**H1. Every committed edit replaces the whole app; focus, caret and place are lost.**
Evidence: `render()` swaps `root.innerHTML` (`main.ts:126`); change handlers render before
saving (`main.ts:325-326`, `338-340`, `349`, `354-355`, `358-359`, `363`, `367-368`); `call()`
renders "Saving..." immediately (`main.ts:60-61`); only `<details data-keep>` survives
(`main.ts:122-136`). No focus restoration exists anywhere.
Cost: entering ten numbers means ten interruptions. Pressing Tab out of a field commits it and
the same Tab's focus lands nowhere, so keyboard-only data entry effectively fails. Clicking a
different field or a tab in one motion can be swallowed by the re-render between mousedown and
mouseup (likely; verify in the host). The "Saving…/Saved" flash happens three DOM rebuilds away
from the field that changed.
Fix: in `render()` (and only there), capture before the swap and restore after:
the active element's `{id | data-s+data-k | data-l+data-i+data-k}`, `selectionStart/End`,
`window.scrollY`, and each `.scroll` container's `scrollLeft`; focus with
`{preventScroll:true}` and re-set the selection. Stop full-rendering for "Saving..." — update
just the status text node. Longer term, split the shell into stable chrome plus a `#view`
region and update only the computed blocks (tiles, chart, table) after a response; the event
contract is already selector-based, so this is a contained change.
Test to add: tab through Runway's six fields typing values; focus must advance field to field,
never fall to `<body>`; type and immediately click a tab; the tab must switch on the first click.

**H2. What-if/draft is half-interactive; actions bypass the guard, writes leak, and the mode silently ends.**
Evidence: guard only in `save()` and only after the local mutation (`main.ts:82-86`,
`324-326`); direct `call()` from CSV import (`main.ts:208`), add investor (`main.ts:251`) and
stage change (`main.ts:300-305`) bypass it; `accept()` clears draft on any response without
`draft` (`main.ts:49`); banner has no controls (`components.ts:22`); sample banner takes
precedence over draft (`components.ts:19-23`); `status=''` on tab switch erases the refusal
message (`main.ts:149`).
Cost: the feature that answers "what if we hire two engineers in March" either refuses to be
edited or silently writes to the real workspace and exits. A CSV import made while exploring a
what-if replaces the saved cap table — data loss dressed as a simulation.
Fix: funnel every mutation through one guarded `intent()` instead of `call()` directly. In
draft: keep edits local to a client-side snapshot, mark the screen dirty, and give the banner a
toolbar — **Keep** (persist the snapshot section by section through `fk_save_section`) and
**Discard** (`fk_get_state` to reload). Until Keep is clicked, no action that writes to the
server may run; if one is attempted, explain and offer Keep/Discard. Show the draft banner even
on sample data.

**H3. UI edits never retire the sample workspace, and the adjacent "Start empty" wipes the real numbers.**
Evidence: only model-driven tools call `fromModel` (`backend/src/server.ts:62-80`, which flips
`isSample`); `fk_save_section` and `fk_import_holders` go straight to `store.update`
(`backend/src/tools/view.ts:44-53`, `92-95`), so `isSample` stays true (`backend/src/store.ts:254`).
The banner keeps telling the founder to "Tell the assistant your real numbers" after they just
typed them (`components.ts:19-21`); the model context keeps labelling the company SAMPLE
(`main.ts:101`); "Start empty" (`main.ts:181-184`, `overview.ts:70`) calls `reset_workspace`
with no confirmation (`backend/src/tools/company.ts:27-44`).
Cost: "Saved" in the footer, "Sample company… a playground" at the top, and the assistant
answering as if the numbers are fictional. Then one click on the button next to the banner
destroys the numbers they just entered. This is the trust-breaking contradiction of the
first-run experience.
Fix: treat the first view-originated save or import as adoption. Server side it is a two-line
change: in `fk_save_section`/`fk_import_holders`, if `isSample`, clear it and reset the company
name only when it still equals the sample name (mirror `fromModel`'s rules). Frontend interim:
replace "Start empty" with "Use my numbers" and route it through an app-only adopt tool; swap
the banner for a dismissible confirmation. Never offer a destructive reset next to a banner
that outlives the data it describes.

**H4. CSV import: "Replace all" by default, and partial imports report nothing.**
Evidence: default mode `replace` in the select and in the handler (`captable.ts:64`,
`main.ts:186-187`); no preview or confirmation; on success `call()` hardcodes `status='Saved'`
(`main.ts:70`) and ignores both the server's note and `structuredContent.import`
(`backend/src/tools/view.ts:97-100`). The demo path does report skipped rows (`main.ts:204`);
the real path does not.
Cost: pasting a Carta export with three bad rows leaves a cap table that is quietly missing
three shareholders. Dilution and founder ownership are then wrong — the exact numbers the
founder will defend in a term sheet — with no signal that anything was dropped.
Fix: default to Append; on Replace, confirm "This replaces N current shareholders with the M
rows parsed from this file." After import, render the report in a persistent surface (banner or
the CSV panel, not the footer): imported count, each skipped row with its source line, warnings.
Reuse the `extra.import` payload the server already sends. Disable the Import button while a
call is in flight.

### MEDIUM

**M1. Empty or malformed numbers commit 0, or do nothing, silently.**
Evidence: `Number(el.value)` for holders/events (`main.ts:313`, `332`); generic branch returns
silently when not finite (`main.ts:344-346`); `field()` renders `Number(value ?? 0) || 0`
(`components.ts:12-13`). Clearing "Cash in bank" and tabbing commits 0 and the runway flips to
"Not set up"; a browser-sanitized value (e.g. "40,000") reads as `''` → 0.
Cost: accidental zeroing of the numbers the whole product is about, with no undo and no message;
silence is indistinguishable from success.
Fix: on blur with an empty field, restore the previous value and show a small inline hint
instead of committing 0; validate on `input` with inline text and `aria-invalid`; clamp visibly.

**M2. A save response can pull the founder back to the previous tab.**
Evidence: saves send `view: state.view` (`main.ts:87`); `accept()` trusts the payload's view
(`main.ts:45`). Save, switch tab while the call is in flight → the response re-sets the old view.
Cost: navigation appears to undo itself; on a slow host this is frequent.
Fix: the view belongs to the client: prefer current local state in `accept()`, or track a
navigation generation and ignore `p.view` when the user moved after the call started.

**M3. Delete is instant; add leaves focus behind.**
Evidence: `del-row` splices and saves immediately (`main.ts:215`, `226`); new rows are appended
with placeholder content (`main.ts:216-217`, `227-228`); no focus moves to the new row.
Cost: a stray click removes a shareholder row (ownership changes silently); adding a row means
finding the new one and replacing "New shareholder" by hand.
Fix: focus and select the first input of a newly added row after render; make delete reversible
for a few seconds via an Undo action in the status area (strikethrough first), no modal.

**M4. One muted footer line carries every outcome; errors look like success.**
Evidence: footer is 12 px `--muted` (`style.css:116`, `components.ts:26-28`); server errors are
written into the same slot (`main.ts:64-69`); "Saved" persists indefinitely; the `aria-live`
element is recreated inside the swapped DOM on every render, so announcements are unreliable.
Cost: a rejected save is read as a saved one; the founder trusts stale numbers.
Fix: move the live region outside the swapped region (a stable element in `app.html` or the
shell root), and use three distinct visual states: saving (subtle), saved (tick that fades
after ~2 s), error (top-of-view banner, `g-poor`, dismissible).

**M5. Validation bounds exist only on the server, so the screen can disagree with disk.**
Evidence: local writes for `runway`/`metrics` accept any number (`main.ts:360-363`) while zod
rejects e.g. gross margin > 100 or negative MRR (`backend/src/tools/schemas.ts:15-18`,
`73-77`); the rejection lands in the footer but the local screen keeps the bad value.
Cost: the founder sees 150% margin and a "Saved"-like footer; the assistant sees 100%.
Fix: mirror the schema bounds in `field()` (min/max) and clamp on commit with an inline note.

**M6. The layout switch reads as a state, not an action; with more profiles it becomes a cycle.**
Evidence: button label names the destination (`components.ts:41-49`), cycles by index
(`main.ts:157-163`), no pressed/selected state, no menu. Switching restructures the header and
duplicates the tiles (`profiles.ts:36-47`) while keeping scroll.
Cost: founders cannot tell which layout is active or find a third one; the switch feels like a
page change rather than a lens.
Fix: a small segmented control or `<details>` menu listing profiles with the active one checked
(`aria-pressed`), and `scrollTo(0)` on profile change.

**M7. Changing view keeps scroll and announces nothing.**
Evidence: `main.ts:148-153` swaps content only; classic's `h1` is the company name
(`profiles.ts:17`), so the heading never changes with the view.
Cost: from deep in a long Runway page to a short Metrics page you land mid-page; screen readers
get no cue that content changed.
Fix: per-view scroll memory (or top), move focus to a `tabindex='-1'` view heading, and
announce the view name via the stable live region.

**M8. Only the CSV draft survives re-renders; other in-progress input is lost.**
Evidence: `csvDraft` is the only preserved draft (`main.ts:37`, `277-280`, `137-138`);
add-investor inputs (`pipeline.ts:45-50`) and the file input are raw DOM, wiped by any render —
including a save on another field or a tab switch.
Cost: type a name, click a stage menu to check something, and the name is gone with no warning.
Fix: either persist small drafts in module state like `csvDraft`, or (better, with H1's fix)
avoid rebuilding untouched regions at all.

**M9. Overview cards are mouse-only.**
Evidence: clickable `<div class='card' data-view>` (`overview.ts:72-78`), `cursor:pointer`
(`style.css:61-62`), no `tabindex`, role or key handling.
Cost: keyboard users cannot use the product's primary navigation shortcuts.
Fix: render cards as `<button>` (block-level styling) or add `role='button' tabindex='0'` and
Enter/Space in the delegated keydown.

### LOW

**L1. Add investor: empty name does nothing; the new card is not shown.** `if (!name) return`
with no message (`main.ts:238`); duplicates explain themselves only in the footer
(`main.ts:240-243`); the server returns `focusInvestor` (`backend/src/tools/view.ts:71`) and the
view ignores it. Fix: inline error, focus the name input, highlight and scroll to the new card.

**L2. Demo dead ends.** In demo mode `call()` short-circuits (`main.ts:55-58`), so the empty
workspace's "load the sample company" button (`overview.ts:69-71`, `main.ts:177-179`) does
nothing but print "Demo mode: changes are not saved" — in the exact screen a reviewer or
recording will hit (`?empty`). Fix: in demo, reset locally from `structuredClone(sample)`.

**L3. Disclosure state is only partly preserved.** "Monthly detail" collapses after any runway
edit (`runway.ts:58`, no `data-keep`), and nested `.scroll` offsets reset. Fix: add `data-keep`;
restore `scrollLeft` with H1's snapshot.

**L4. The exit value is invisible state.** `exitValue` lives in memory only (`main.ts:34`,
`347-349`; `captable.ts:180`), is not saved, and is not labelled as such; a reload quietly
reverts payouts to $100M. Fix: label "planning figure, not saved", or persist it in content.

**L5. File selection gives no feedback.** Choosing a CSV only fills the textarea
(`main.ts:285-297`); a later render resets the file input while the text survives. Fix: status
"Loaded file.csv (N lines)" and keep the filename visible.

**L6. Briefing hides the editable view behind a disclosure.** `profiles.ts:44-46`. On an empty
workspace, the fields the founder needs are one click down. Fix: default-open the full view when
the brief has no stats (empty/not-set-up).

**L7. Small touch targets.** 32 px minimum on phone (`style.css:197-198`); 44 px is the usual
floor for numeric fields used in a hurry. Minor.

**L8. Unknown `?ui=` value falls back silently.** `main.ts:114` uses classic, but the layout
button then offers "Classic layout" while classic is already active (`components.ts:43-44`).
Cosmetic; validate the value in `resolveUiConfig` (`config.ts:36`).

---

## What works (keep it)

- Roving tabindex, arrow/Home/End with wraparound and deliberate focus restore on the tab row
  (`main.ts:255-275`) — correct and rare.
- `details[data-keep]` preservation and the CSV draft are the right pattern; they just need to
  cover more state.
- Empty and partial states speak like an analyst, not a form: "No shareholders yet", "Rules of
  thumb, not targets", the "raise for 18 months" tile. This is the product's voice.
- Profiles really are a clean seam: briefing uses only `brief()` + the registered views and
  touches no view internals (`profiles.ts`).
- Dangerous defaults are mostly absent on the server (zod bounds, repair-on-read), so the
  interaction fixes above are frontend-shaped.

---

## Three ideas for the next month (all contained in this single-file view)

**1. "Anchor-preserving render" — make editing feel like a spreadsheet.**
The biggest UX delta per line of code. In `render()`, snapshot focus (by data attributes),
caret, page scroll and container scroll; restore after the swap; update only the status text
for "Saving…"; after a server response, patch only the computed regions (tiles, chart, summary
table) instead of the whole shell. Add two live touches on top: while a number field has focus,
recompute and update just the headline tile with `textContent` on `input` (no full render), and
show a tiny per-field "saved" tick that fades. This makes typing six numbers feel instant,
makes the runway respond while you type, and fixes the keyboard flow that is broken today.
Effort: one focused day; no server change; add a Playwright or jsdom test that tabs through
fields and asserts focus and values.

**2. "What-if workbench" — turn the draft banner into a real tool.**
Give the banner a toolbar (Keep / Discard / "compare with saved") and stop letting any action
write while a scenario is open. Edits apply to a client-side snapshot and recompute live; the
stat tiles show the delta to the saved plan (e.g. "Runway 13.3 → 16.9 mo"). Keep persists
section by section through `fk_save_section`; Discard reloads via `fk_get_state`. For the first
time the founder can answer "what if we hire two engineers in March" without leaving the view,
and the misleading "nothing here is saved" state becomes a safe sandbox. Effort: two days,
frontend only.

**3. "Review draft" — a shareable one-screen output.**
A single button (in both profiles, and the natural reason to use Briefing) that composes a
markdown summary from the same core functions: company snapshot, runway with cash-out month,
metrics grades, committed vs target pipeline, and what changed since the founder's last visit.
Render it in a modal-ish panel with Copy / Download .md. It gives the founder something to send
a co-founder or investor, makes the briefing profile earn its place, and turns the tool from a
dashboard into a weekly ritual — the retention loop that matters more than any new view.
Effort: one day, frontend only; the `brief()` contract already has most of the numbers.

If only one thing ships this week: H1. If two: H1 + H2.

---

## Suggested order

1. H1 focus/scroll anchoring (and the click-after-blur swallow).
2. H2 draft funnel: Keep/Discard, no writes from draft.
3. H3 sample adoption on first UI save; remove the unguarded destructive reset.
4. H4 import: append default, confirm on replace, show the report.
5. M1 empty-field behaviour, then M2 tab race, M4 status surface.
6. The rest by cost of the flow they touch.

## Appendix: files read

- `frontend/src/main.ts`
- `frontend/src/ui/views/{overview,runway,captable,metrics,pipeline,index}.ts`
- `frontend/src/ui/{profiles,components,config,registry,types,event-lists}.ts`
- `frontend/src/style.css`, `frontend/app.html`
- `backend/src/tools/view.ts`, `backend/src/tools/company.ts`, `backend/src/tools/schemas.ts`,
  `backend/src/server.ts` (payload/fromModel), `backend/src/store.ts`
- `key_decisions/2026-12-04-ui-layer.md`, `docs/ARCHITECTURE.md`, `data/sample-workspace.json`
