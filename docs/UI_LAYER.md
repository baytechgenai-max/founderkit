# The pluggable UI layer

Last verified against the code: **2026-12-28**.

The view ships as one self-contained HTML file, so "pluggable" here means *code
seams*, not a runtime plugin loader. Every screen and every layout is a plain object
that registers itself; `frontend/src/main.ts` composes whatever is registered.

## The four layers

| Layer | Files | Job |
|---|---|---|
| Contracts | `ui/types.ts` | `State`, `View`, `UiConfig`, `UiContext`, `ViewDefinition`, `UiProfile`, `Brief`, `ShellInput` |
| Registries | `ui/registry.ts`, `ui/actions.ts` | `Registry<T>` plus the `viewRegistry` / `profileRegistry` / `actionRegistry` / `toolbarRegistry` singletons |
| Views | `ui/views/*.ts`, `ui/views/index.ts` | One module per tab; returns the markup for its section only |
| Profiles | `ui/profiles.ts`, `ui/layouts/*.ts` | Layouts; return the whole screen and place the active view |

Shared helpers: `ui/components.ts` (see below), `ui/config.ts` (preferences),
`ui/bounds.ts` (input bounds mirrored from the server schemas), `ui/event-lists.ts`,
`ui/share-rounding.ts` (whole share counts as a function of the workspace state, with a
note per field rounded), `ui/field-errors.ts` (inline field messages), `ui/whatif.ts` (what-if Keep / Discard,
built on the action registry), `ui/term-sheet.ts` (the draft term sheet panel: reads the
`term_sheet_draft` result, renders the draft on the cap table view, Copy Markdown),
`ui/cap-table-audit.ts` (the cap table audit panel: reads the `cap_table_audit` result,
renders the counts and findings by severity at the top of the cap table view, Close) and
`ui/investor-returns.ts` (the investor returns panel: reads the `investor_returns` result,
renders the proceeds-by-investor table on the cap table view), `ui/founder-split.ts` (the
founder split panel: reads the `cofounder_split` result, renders the cofounder shares, factor
weights, vesting terms and monthly vesting schedule on the cap table view, Copy Markdown),
`ui/grant-planner.ts` (the grant planner panel: an interactive plan of option grants for planned
hires on the cap table view — view-only draft rows and defaults, `planOptionGrants` from core,
actions `gp:add` / `gp:remove` / `gp:edit` / `gp:apply`, seeded by an `equity_grant_planner`
result; see [The grant planner panel](#the-grant-planner-panel-uigrant-plannerts)) and
`ui/sync.ts` (section revisions and compact save replies; see
[Staying in sync](#staying-in-sync-with-the-saved-workspace-uisyncts)).

The contract every view implements:

```ts
export interface ViewDefinition {
  id: View;            // any string; the built-in ids autocomplete
  label: string;
  render(state: State, ctx: UiContext): string;
  /** Optional summary; profiles that do not want it simply ignore it. */
  brief?(state: State, ctx: UiContext): Brief | null;
}
```

## How to add a view (one module, one registration)

1. Add a module exporting a `ViewDefinition`. Compute numbers with `@founderkit/core`,
   not inline. `View` is `KnownView | (string & {})`, so a new id needs no edit to
   `types.ts`.

```ts
// ui/views/kpis.ts
const kpis: ViewDefinition = {
  id: 'kpis',
  label: 'KPIs',
  render(s: State): string { /* markup, every user string through esc() */ },
  brief(s: State): Brief | null { /* optional one-screen summary */ },
};
export default kpis;
```

2. Import it and add it to the list in `ui/views/index.ts` (tab order = array order):

```ts
const defaultViews: ViewDefinition[] = [overview, runway, captable, metrics, pipeline, kpis];
```

That is the whole change for a **read-only** view: it gets a tab in classic and
briefing, a section in the one-pager (if it has a `brief`), keyboard navigation, focus
handling and failure isolation. `frontend/test/pluggability.test.ts` registers a
throwaway view with an unknown id and checks all of this.

An **interactive** view can reuse the existing input contracts without touching
`main.ts`: `data-s='runway|metrics|capTable|round|pipeline' data-k='<field>'` saves a
field of that workspace section (bounded by `ui/bounds.ts`), and `data-l`/`data-i`/`data-k`
edits rows of `holders`, `safes`, `hires`, `raises`, `oneOffs`. Anything else (a button
that computes and saves, an input with its own rules, a toolbar button) is an
**action**, registered as below. Only a brand-new workspace section still needs a
server schema.

## How to add an action or a toolbar button (registration, no `main.ts` edit)

`ui/actions.ts` holds two more registries. A view module registers what it needs next
to its `ViewDefinition`:

```ts
// ui/views/goals.ts
import { registerAction, registerToolbarItem } from '../actions';

registerAction({
  id: 'goals:double',          // namespace your ids
  mutates: true,               // refused (with a notice) while a what-if is on screen
  run(a) {                     // a: ActionApi
    a.state.workspace.metrics.mrr = (a.state.workspace.metrics.mrr ?? 0) * 2;
    a.save('metrics', { mrr: a.state.workspace.metrics.mrr }, 'Doubled the goal.');
  },
});
registerToolbarItem({ id: 'goals-ask', label: 'Ask about goals', action: 'goals:ask', views: ['goals'] });
```

- Any element in the view with `data-act='goals:double'` runs it: buttons and links on
  click, inputs and selects on change (read `a.el.value`; `a.trigger` says which).
- Toolbar items render as buttons at the top of the active view in `classic` and
  `briefing` (`viewToolbar()`), filtered by `views` and an optional `when(state, ctx)`.
  The one-pager has no toolbar. Print CSS hides it.
- `ActionApi` is the whole surface: `state` (live; mutate the workspace, then `save`),
  `ctx`, `el`, `trigger`, `save(section, data, note?)`, `callTool(name, args, { ok })`,
  `reload(note?)`, `render()`, `navigate(view, layout?)`, `setStatus(text, tone?)`,
  `focusAfterRender(selector, select?)`, `fieldError(target, message | null)`, `ask(text)`.
  Each one already handles demo mode (nothing is sent), what-if mode (`save` refuses),
  deferred rendering, announcements and stale responses.
- Failure isolation: a throw or a rejected promise becomes an error status
  ("That action failed: …"); the view keeps working.
- The shell's own ids (`RESERVED_ACTIONS`: `ui-profile`, `ui-density`, `ask`, `sample`,
  `fresh`, `import-csv`, `add-row`, `del-row`, `add`, `undo`) are dispatched first.
  `registerAction` refuses them with a console warning instead of registering an
  action that could never run. Any other id replaces an earlier registration.
- **Replacement warnings (dev only).** Registering a view, profile, toolbar item or
  non-reserved action id that already exists replaces the earlier entry and logs one
  `console.warn` per id per registry naming the kind, the id and the old/new labels
  (`FounderKit: view id 'kpis' was registered twice; the earlier registration (was
  "KPIs", now "KPIs 2") is replaced.`). Distinct ids are silent. `import.meta.env.DEV`
  gates this: it is true in Vite dev and under vitest and replaced by `false` in the
  production bundle, so nothing is logged there. `setDevWarnings(false)` in
  `ui/registry.ts` is the test hook for the production path.

The built-in what-if **Keep / Discard** (`ui/whatif.ts`) uses exactly this path, and
`frontend/test/actions.test.ts` registers a throwaway "Goals" view with an action and a
toolbar button and checks dispatch, the what-if guard, failure isolation and the
reserved ids.

## How to add a layout (one module, one registration)

Implement `UiProfile` in its own module and add it to `builtInProfiles` in
`ui/profiles.ts`. No view is touched. `ui/layouts/one-pager.ts` was added exactly this
way on 2026-12-11 to test the path.

```ts
export interface UiProfile {
  id: string;
  label: string;
  /** One line shown as the option's tooltip in the layout menu. */
  description: string;
  shell(input: ShellInput): string;
}
```

```ts
// ui/profiles.ts
const builtInProfiles: UiProfile[] = [classicProfile, briefingProfile, onePagerProfile];
for (const profile of builtInProfiles) profileRegistry.register(profile);
```

`ShellInput` gives `state`, `ctx`, `views` (all registered), `profiles` (for the menu)
and `status`. Build a shell from the helpers so every layout gets the same behaviour:

| Helper | Use |
|---|---|
| `activeView(views, state.view)` | the view to show (falls back to the first) |
| `safeRender(view, state, ctx)` / `safeBrief(...)` | render or brief one view; a throw becomes an inline alert for that view only |
| `viewNav(views, state.view, chips?)` | tab row: `nav` landmark > `role=tablist` > `role=tab` buttons, roving tabindex |
| `viewPanel(view, body)` | `<main>` + `role=tabpanel` labelled by the active tab; use it with `viewNav` |
| `uiTools(config, profiles)` | layout `<select>` (two or more profiles) and the Compact toggle (always) |
| `banner(state, ctx)` / `footer(status, ctx)` | sample / what-if banners (what-if offers Keep / Discard when the changed section is known); status line plus Undo and "Ask for advice" |
| `viewToolbar(state, ctx)` | registered toolbar buttons for the active view; empty string when there are none |
| `tile(label, value, sub, tone)` | stat tile; `tone` must be `g-great|g-good|g-ok|g-poor|muted`, anything else is dropped |

A shell without tabs (like the one-pager) still wraps its content in `<main>`. To link
to another layout, give a button `data-view='<id>' data-ui='<profile id>'`: the click
switches view and layout together (the one-pager's "Open" buttons do this).

`render()` sets `body[data-ui]` and `body[data-density]`, so CSS can target a profile
(`body[data-ui='one-pager'] .tiles.brief b { ... }`). An unknown profile id falls back
to `classic`, and the layout menu then shows `classic` as selected.

## The built-in layouts

| id | What it is for |
|---|---|
| `classic` | Tabs along the top; every section one click away. Default. |
| `briefing` | Headline and stats for the active view, full view in a disclosure (opened automatically when the section is not set up yet). |
| `one-pager` | Every view's brief on one page in tab order, no editors; print CSS hides the controls. For a weekly look, a screenshot or a printout. |

## The optional `brief()` contract

`brief()` returns `{ headline, sub?, stats: [{ label, value, sub?, tone? }] }`.
`briefing` calls it for the active view; `one-pager` calls it for every view and skips
views without one (overview). `classic` ignores it. A brief must compute from the same
core functions as `render`, or the two will drift. A brief that throws is treated as
"no brief".

## Configuration precedence

`?ui=briefing&density=compact` **>** `localStorage['founderkit.ui.v2']` **>**
`{ profile: 'classic', density: 'comfortable' }`.

The storage key carries its schema version (`founderkit.ui.v2`; `UI_SCHEMA_VERSION`
and `UI_STORAGE_KEY` in `ui/config.ts`). Builds before 2026-12-22 wrote the unversioned
`founderkit.ui` key (schema v1). Reading a stored preference is deterministic across
builds:

- the current key is read as is;
- an older key (`founderkit.ui`, `founderkit.ui.v1`, or any `founderkit.ui.v<n>` with
  `n` below the current version) is read once, copied to the current key and removed;
- a key from a newer or unknown version (`founderkit.ui.v3`, `founderkit.ui.vnext`) is
  never read: the defaults are used and the status line says so, so an older build
  cannot misread a newer preference shape.

`resolveUiConfigState()` returns `{ config, source, notice? }` (`source` is `current`,
`migrated`, `unsupported` or `default`); `resolveUiConfig()` returns just the config.
`main.ts` shows `notice` in the status line (and announces it) on load. A future shape
change bumps `UI_SCHEMA_VERSION` and the key name together.

The URL value is a starting point, not a lock: choosing a layout or toggling Compact
persists the choice and removes `ui` / `density` from the URL (`history.replaceState`,
guarded), so the choice survives a reload. Storage access is try/catch-guarded and
stored values are type-checked. UI preferences stay out of the workspace JSON.

## What `main.ts` owns

- State and drafts: `state`, `status`, `exitValue`, `csvDraft`, `csvMode`,
  `investorDraft`, the draft term sheet the assistant last showed (`termSheetDraft`,
  from a `term_sheet_draft` result: cleared by any other model result, kept across the
  view's own saves, ignored for a text-only result; demo `?termsheet` loads one), the
  cap table audit the assistant last ran (`capTableAudit`, from a `cap_table_audit`
  result: the same lifetime, and the `audit-dismiss` shell action clears it; demo
  `?audit` loads one), open
  investor returns the assistant last showed (`investorReturnsView`, from an
  `investor_returns` result: the same clearing and keeping rules; demo `?investorreturns`
  loads one), the cofounder split the assistant last showed (`founderSplitView`, from a
  `cofounder_split` result: the same clearing and keeping rules; demo `?foundersplit` loads
  one), the grant planner draft's seeding from an `equity_grant_planner` result
  (`seedGrantPlannerFromResult`, which opens the panel; the draft itself lives in
  `ui/grant-planner.ts`; demo `?grantplan` loads a sample plan), open
  `details[data-keep]` panels (a `Map` fed by a capture-phase
  `toggle` listener, so panels keep their state across view switches), the last
  deletion for Undo. (The interim `sampleEdited` flag is gone: the server now adopts the
  sample on the first view save and the reply says `adopted: true`, which the status line
  reports through `adoptedStatus()`; see `key_decisions/2026-12-11-sample-semantics.md`.)
- The MCP App connection: `callServerTool` for the view-only tools, `toolresult` /
  `hostcontextchanged`, the debounced `updateModelContext`, `sendMessage`.
- Rendering and its safety rules:
  - **Deferred renders.** A render caused by `change` runs on the next task and never
    while a pointer button is down. Otherwise committing a field by clicking a tab,
    a button or the next field swallowed that click, and Tab after an edit stayed on
    the same field. Verified in headless Chrome (`frontend/scripts/browser-check.mjs`).
  - **Focus.** Focus and caret are restored by selector after each render; an action
    can force a target (new row's name, the row after a delete, an invalid field). Focus
    is never restored when the frame does not have focus (the founder is typing in chat).
  - **Responses.** Server calls go out one at a time (`callChain`). A save response keeps
    the founder's current tab. Only the latest call's reply is merged into the screen; a
    superseded reply only updates the revisions of the sections it touched, so the next
    queued save is checked against it (see below).
  - **Announcements.** One persistent `#live` region in `app.html`; `announce()` clears
    it and sets the text on the next task, so repeated messages are spoken again.
    "Saving..." is shown but not spoken; view switches announce "<Label> view".
- Validation: empty or unreadable numbers are refused (old value kept, reason announced,
  focus returned); numbers are clamped to `ui/bounds.ts`, with a note when clamped.
  Share counts are whole numbers from 0 to 10^13: a fraction typed in a share field is
  rounded and saved, and a workspace that arrives with a fraction (a host result, a reload,
  a demo state) is rounded by `roundWorkspaceShares()` in `accept()`, with the same message
  under each field and in the status line (`ui/share-rounding.ts`).
- Inline field messages (`ui/field-errors.ts`): every refusal, clamp and server
  rejection is also written under the field, linked with `aria-describedby`. Errors set
  `aria-invalid`; notes (a clamped value that was saved) do not. A field inside a
  `<label>` gets an explicit `aria-label` with the label's own text, so the message
  never leaks into its name. Messages live in a selector-keyed map that survives
  re-renders; a valid commit, typing a fix (investor name, CSV text), switching view,
  adding or deleting a row of that list, or new numbers from the conversation clear
  them. The live-region announcement still happens. Checked in headless Chrome through
  the accessibility tree (name, description, invalid).
- What-if scenarios: a tool result with `draft: true` sets `state.draft` and
  `state.draftSection` (`runway`, `capTable` or `metrics`, from the result's `view`).
  Editing stays blocked; the banner offers **Keep these numbers** (`fk_save_section`
  with the whole changed section, `delta: false` — the reply is the whole saved
  workspace, because a draft can be a blank example company (`starter_scenarios`) or
  have the sample's numbers dropped, so a compact reply merged into it would blank
  the other views until a reload — and, as `expectedRevision`, the revision of that
  section in the *saved* workspace the what-if was made from) and **Discard what-if**
  (`fk_get_state`). If the section was saved elsewhere since, Keep is refused, the
  what-if stays on screen and the status points at Discard. No new server tool was
  needed. In demo mode `?whatif` loads a runway scenario to try it.

It must never contain view markup, financial math, layout chrome, or branches on
"which view is this".

## The grant planner panel (`ui/grant-planner.ts`)

The cap table view shows a `<details class='detail gp-panel' data-keep='grant-planner'>` at the top
(after the assistant's panels): an interactive plan of option grants for planned hires. Its
state is a view-only draft in the module (`getGrantPlannerState()`), not in the workspace:
`rows` (each `{ id, name, mode: 'shares' | 'pct', shares, pct, strike, months, cliff, date,
afterRound }`, numbers kept as the text the founder typed) and plan-level defaults (`asOf`,
`grantDate`, `months` 48, `cliff` 12, `strike` blank = the saved round's price per share, else 0).
`evaluateGrantPlan(ws, state, today)` validates each row in plain words (blank rows are not
errors; an incomplete or invalid row says what is missing and is not counted), builds the
`planOptionGrants` input from the ready rows (per-hire overrides only where the row gives them)
and calls `planOptionGrants` from `@founderkit/core` — the same function the
`equity_grant_planner` tool runs, no separate math — cached by its inputs (the view re-renders on
every edit). Core's errors are shown as text; an empty saved cap table and `grants[i]` in a core
message are rewritten to the view's words ("planned hire N").

- **Actions** (registered through `ui/actions.ts`, dispatched by `data-act`; every control
  carries its own `id` so focus and caret survive the re-render): `gp:add` appends a blank row and
  focuses its name field; `gp:remove` removes a row and focuses the next remove button (or Add);
  `gp:edit` (an input or select on change, `data-row` and `data-k`) writes the row or default and
  announces the plan summary (grants, shares, share of fully diluted, pool, dilution, rows not
  counted yet) through `setStatus`; `gp:apply` (`mutates: true`, so refused with the standard
  notice during a what-if) saves the plan.
- **Apply** (`grantsForCapTable`): the plan's grants as core modelled them (outcome shares,
  strike, `grantDate`/`totalMonths`/`cliffMonths`, `afterRound`), after the saved grants; a saved
  plain `optionsGranted` total with no individual grants is carried as one grant named
  `Options granted` at strike 0 and `optionsGranted` becomes 0 (grants listed are the granted
  options); `optionPoolAvailable` falls by the planned shares granted before the saved round
  (every planned share when no priced round is saved). The save goes through `fk_save_section`
  (`section: 'capTable'`, the same guarded path as a field edit); when it succeeds the applied
  rows are removed and the rest stay. Demo mode applies locally. The saved cap table then gives
  the plan's after side (`code/test/grant-plan.test.ts`).
- **Seeding from the assistant**: `main.ts` `accept()` calls `seedGrantPlannerFromResult(p)`
  for a result that is not the view's own save. A valid `equity_grant_planner` payload (its
  report: `asOf` and each grant's `holder`, `shares`, `requestedPct`, `strikePrice`,
  `afterRound`, `totalMonths`, `cliffMonths`, `grantDate`) replaces the draft rows (first
  grant's vesting as the defaults, each grant's resolved strike and differing vesting/date as
  its own overrides) so the panel shows the same numbers; `main.ts` also opens the panel
  (`panels.set('grant-planner', true)`). Any other result leaves the founder's draft alone —
  unlike the result panels above, an editable draft is not cleared by the next chat answer.
  Demo `?grantplan` seeds a two-hire sample plan.
- **Markup**: rows wrap like the option grants editor (`.grantrow`), each with name, Grant as,
  Shares / % of fully diluted, Strike, Vesting months, Cliff months, Grant date, Granted (before
  or after the round) and a remove button, all labelled `planned hire N`; the results are four
  tiles, a grants table, the pool lines and warnings, and the cap table effect table, each table
  in a named focusable `.scroll` region. Unit-tested in
  `frontend/test/grant-planner-panel.test.ts`.

## Staying in sync with the saved workspace (`ui/sync.ts`)

The workspace can change behind the view: another chat, another window of the same
host, or a hand edit of `workspace.json`. `ui/sync.ts` holds the pure merge and
bookkeeping functions for this (unit-tested in `frontend/test/sync.test.ts`);
`main.ts` (`accept()`, `call()`, `send()`, `refreshSaved()`) wires them in. Design
record: `key_decisions/2026-12-11-response-shape.md`.

**Revisions.** Every tool result carries `revisions`, one content hash per section
(`company`, `runway`, `capTable`, `metrics`, `pipeline`), kept as `state.revisions`. A
what-if result carries the saved workspace's revisions, not the draft's.

**Outgoing saves.** `withSyncArgs(tool, args, revisions)` adds `delta: true` to the three
view save tools (`fk_save_section`, `fk_save_investor`, `fk_import_holders`) unless the
caller set its own `delta` (what-if Keep sends `delta: false` for the whole saved
workspace) and, unless the caller already set one (Keep does), `expectedRevision` for
the guarded section:
`guardedSection()` returns the saved section for `fk_save_section`, `pipeline` for
`fk_save_investor`, and nothing for `fk_import_holders` (replace mode replaces by intent,
append appends on the server). Other tools are sent unchanged.

**Compact replies.** A save with `delta: true` gets back `revisions` and
`delta: { isSample, updatedAt, sections?, patches?, investors? }` instead of the whole
workspace. `mergeDelta(ws, delta)` returns a new workspace (never mutates): `sections`
replace the view's copy, `patches` are shallow-merged into a section, `investors` are
upserted by id. The server sends `patches` / `investors` only when `expectedRevision`
matched, because only then is the rest of the view's copy known to be current.
`touchedSections(delta)` lists what the delta carried data for.

**Revisions after a reply.** `absorbRevisions(known, reply, touched)` takes the reply's
revision only for touched sections and returns the other sections whose revision moved
as `stale`. `accept()` then queues one `fk_get_state` reload (`refreshSaved()`) and says
"Saved. The runway changed elsewhere and was reloaded." A stale section keeps its old
revision until the reload lands, so a save already queued for it is refused by the
server rather than applied over the change. A full workspace (from the chat or
`fk_get_state`) replaces the copy and its revisions outright.

**Edits made on a copy that was replaced.** `SectionEpochs` keeps a counter per section.
`accept()` bumps it (via `changedSections(before, after)`) whenever a full result
replaces a section with different content. `call()` records the counter when the edit is
made; `send()` drops the call if it moved before the call went out, and shows "Not
saved: the runway was replaced by newer saved numbers before this edit was sent" under
the field. Without this, the queued edit would go out with the new revision and
overwrite what replaced it.

**Refusals.** A stale `expectedRevision` comes back as `isError` with a plain sentence
and `structuredContent.conflict`. The sentence goes through the normal inline-message
path (under the field, `aria-describedby`, status line). For a normal edit the view then
reloads the saved numbers and says the edit was not saved; during a what-if it keeps the
scenario on screen and points at Discard.

**Compatibility.** A view on a server without revisions sends no `expectedRevision` and
merges full replies; the functions treat a missing revision on either side as
unchanged. An older view on a new server sends neither field and gets full replies.

**Row-level saves.** List rows (`holders`, `safes`, `hires`, `raises`, `oneOffs`) carry a
stable `id`; the store fills one in for older files (derived from position and content, so
every load agrees) and for rows a tool adds without one. `main.ts` `commitRows()` sends
only what changed: `rowChanges(list, before, after)` diffs by id into
`{ op: 'insert' | 'update' | 'delete', list, id, base, row, at }`, where `base` is the row
as it was before the edit, and the save goes out as `fk_save_section { section, rows }`
with no `data`. New rows get `newRowId(list)`. Investor saves send `base` (the investor
before the edit; `null` for a new one). If the section's revision is stale, the server
checks just those rows (`backend/src/rows.ts`): edits to different rows merge, an edit to
a row that changed or was removed elsewhere is refused with
`conflict: { section, list, id, reason }`, and nothing is written. A merged reply carries
`merged: true` and the whole section, and the status says it also shows changes made
elsewhere.

**Field-level saves.** A single-field edit (`data-s`/`data-k`: `cash`, `optionsGranted`,
a metric, the priced round, the pipeline target) sends `base` next to `data`: the value
each field had before the edit, read with `fieldBases(sectionBefore, data)` (a copy;
`null` for a field that was not set). With a stale revision the server compares each
field with the saved one (`checkFieldBases` in `backend/src/rows.ts`, in saved form via
`canonicalField`), so a cash edit lands although another window added a hire, and the
reply is `merged: true` with the whole section. A field that changed elsewhere is refused
with `conflict: { section, field, reason: 'changed' }` and a sentence naming it ("The
cash in bank was changed somewhere else ..."); nothing is written and the view reloads.
The priced round is one value: two windows editing different round fields conflict.

**Self-checked saves.** `isSelfChecked(tool, args)` marks saves that carry everything they
were based on: row changes, fields all named in `base`, or an investor with `base`. One
made on a copy that was replaced since (epoch moved) still goes out, but without
`expectedRevision` (`withSyncArgs(..., { unverified: true })`), so the server checks its
rows and fields instead of trusting the revision. After a merged or unverified reply the
section's epoch is bumped, so any other queued save made on the old copy is checked the
same way (self-checked) or dropped (everything else) rather than sent blind.

Still per section: whole-list saves (what-if Keep, an older view, `rowChanges()` returning
null because a row has no id) and `ActionApi.save()` from a registered action, which sends
no `base`. A stale one is refused and the view reloads. Rows are never reordered by the
view, so `rowChanges()` does not express order.

## Constraints

- **Single-file bundle.** Registration happens at import time; no runtime plugin
  loading, and every new view or profile means a rebuild.
- **Event contracts are `data-*` attributes**, read by delegation inside `#app` only:
  `data-view` (navigate; with `data-ui`, also switch layout), `data-act` (shell: the ids in
  `RESERVED_ACTIONS` in `ui/actions.ts` — `ui-profile` on a select, `ui-density`, `ask`,
  `sample`, `fresh`, `import-csv`, `import-ocf`, `ocf-cancel`, `add-row`, `del-row`, `add`,
  `undo`, `add-later`, `del-later`, `share`, `share-copy`, `share-close`, `audit-dismiss`;
  registered: `whatif-keep`, `whatif-discard` and any id from `registerAction`), `data-tool`
  (toolbar item id, for focus restore),
  `data-s`/`data-k` (single field), `data-l`/`data-i`/`data-k`
  (row field), `data-inv` (investor stage select), and the ids `#csv-text`, `#csv-mode`,
  `#csv-file`, `#nv-name|firm|check` (Enter in any of them adds the investor).
- **`esc()` everywhere.** Any interpolated string that can contain user or model data
  goes through it; it also escapes `'`, which is why attributes use single quotes.
- **Re-render safety.** The DOM is replaced wholesale on every change. Panels that must
  stay open need `<details data-keep='unique-id'>`; scroll regions keep `scrollLeft` when
  they carry `role='region'` and a unique `aria-label`.
- **Accessibility patterns to keep:** row editors name the row (`aria-label='Shares,
  shareholder 2'`, `'Remove shareholder Maya (CEO)'`); tables have a `caption` (may be
  `sr-only`) and `th scope='row'`; horizontally scrolling containers get
  `tabindex='0' role='region' aria-label='…, scrollable'`; form controls use
  `--line-strong` borders (3:1); focusable scroll boxes show the inset focus ring;
  grades are words next to their colour (`(great)` on the overview, the grade word on
  the Metrics view). `frontend/test/accessibility.display.test.ts` checks these on
  every view and layout (sample, empty and 80-character-name data).
- **Long text.** Names can be 80 characters with no spaces (company, holder, investor,
  SAFE, round, offer). Text containers that show them carry `overflow-wrap: anywhere`
  (header, cards and insights, tiles, banners, panels, pipeline columns, footer status,
  field messages, export previews) and grid/flex items that hold them use
  `min-width: 0`; the browsers check at 320 px includes a long-name sweep.
- **Row editors.** List-row editors either scroll sideways in a `.list.cap` region
  (`.row.holder`, `.saferow`, with a min-width) or wrap their fields (`.noterow`,
  `.secondrow`, `.grantrow`) so a phone never needs a sideways scroll; a new row editor
  needs one of the two.

## Checking a change

```bash
npm run verify                                   # typecheck, vitest, both builds
node --experimental-websocket frontend/scripts/browser-check.mjs   # headless Chrome, demo build
```

The browser check runs click-swallow, Tab flow, live-region, keyboard, layout,
responsive (320/390/768, light/dark, screenshots in `$TMPDIR/fk-ui-shots`), a
built-in contrast/structure audit that proves itself against planted defects, inline
field messages (read back from Chrome's accessibility tree), what-if Keep / Discard
on `?whatif`, share rounding (a typed fraction; the `?fractional` state) and the grant planner
(`grantPlanner`, on `?grantplan` at 390 px: seeded rows and tables, the panel fits with no two
controls or blocks overlapping, every control inside the viewport and both tables in named focusable
scroll regions, a typed edit committed on Tab updates the plan and announces it, a row without a
name is skipped with its message, Add / remove with focus kept, keyboard-only Enter on Add and on a
row's remove button, the demo Apply, the disclosure's name and keyboard toggle, Tab order through
every row control, a zero-share row's linked message, a bad default as a `role=alert` banner, and
the 1280 px layout with its two named focusable scroll regions). Its shared route
list covers the update view, the five cap-table panels
(`?termsheet`, `?audit`, `?investorreturns`, `?foundersplit`, `?grantplan`), `?whatif` and the empty workspace; the
long-text suite adds 80-character names with no spaces (through the view's own add
flows for a shareholder and an investor) at 320 and 390 px in both themes and checks
that the empty cap table keeps its editor open and focused after the first shareholder.
`--port` picks the CDP port (default 9513).
`--axe /path/to/axe.min.js` adds axe-core; `--host http://127.0.0.1:3400/` drives the
real save path through `infra/dev-host` (use a throwaway `FOUNDERKIT_HOME`). The dev
host's own `?selftest` also covers Keep / Discard through the real view-only tools.
The demo build never calls the server, so the browser check does not exercise
`call()` or `ui/sync.ts`. `backend/scripts/view-e2e.mjs` does: it runs the built view in
headless Chrome inside the SDK's AppBridge, relays tool calls to the real server over
stdio and checks compact replies, rapid edits, a same-field refusal plus reload, a
field-level merge, a section changed elsewhere, a stage change, and Keep refused /
allowed / Discard
(`npm run build`, then `node --experimental-websocket backend/scripts/view-e2e.mjs --port 9541`).
Since round 48 it also checks the Grant planner's **Add to my option grants** save through
`fk_save_section` (the plan's grants and the plan's `pool.after`, the applied rows cleared) and a
workspace file through `export_workspace` → `import_workspace` (attached file, a preview that writes
nothing, `save: true` restoring every section). Round 49 adds a cut-off workspace file refused with
plain text and no stack (the saved workspace and the view unchanged), the Grant planner at 390 px
inside the host (the panel fits, no controls or blocks overlap, every control inside the viewport,
both tables named focusable scroll regions) and the startup race (the view's 1.5 s fallback
`fk_get_state` reply is held until after the model's `runway_simulator` result and must not replace
it): 25 checks. `view-e2e` 25/25 was last run on 2026-12-28 (round 49) with the browser check
67/67; the `--host` suite 8/8 and the `?selftest` what-if leg passed on 2026-12-15 (`STATUS.md`,
demo and verification pass).

## Known limits

- A view that needs a brand-new workspace section still needs a server schema and a
  `fk_save_section` enum entry; actions can only save the existing sections.
- Built-in row and form actions (`add-row`, `import-csv`, `add`, …) still live in
  `main.ts` as reserved shell actions. They close over module state (pending CSV
  replace, OCF / financials / subscription previews, undo, focus targets) that
  `ActionApi` does not expose, so moving them onto the registry is not a small change.
- Keep saves the whole changed section. A save of that section made elsewhere between
  the what-if and Keep is no longer overwritten: Keep is refused (see
  [Staying in sync](#staying-in-sync-with-the-saved-workspace-uisyncts)).
- Edits from two windows merge when they touch different rows or different fields;
  the same row or field is refused. Whole-list saves (Keep) and saves from registered
  actions (`ActionApi.save()` takes no `base`) are still checked per section, and the
  second writer is refused and reloads.
- The grant planner draft is view-only: it lives in memory for the page session (not in the
  workspace JSON, not in a read-only link, not synced across windows), so a reload starts empty;
  a new `equity_grant_planner` result replaces it. It has no per-hire `kind` field (planned
  grants are saved as `employee`, the core default) and no row reordering; editing the workspace
  elsewhere while a plan is typed re-measures the same rows on the new cap table.
- Delete has Undo for the most recent row deletion only.
- No live MCP host (Claude, VS Code) has been run against these changes yet.
