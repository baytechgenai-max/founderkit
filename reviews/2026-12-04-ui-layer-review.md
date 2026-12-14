# UI layer review — 2026-12-04

Scope: `frontend/src/main.ts`, `frontend/src/ui/types.ts`, `registry.ts`, `config.ts`,
`components.ts`, `profiles.ts`, `event-lists.ts`, `ui/views/*.ts`. Read-only pass; no
source files were changed. Line numbers reflect the working tree on 2026-12-04 and may
move under parallel edits.

## Summary

The extraction worked: contracts are typed, views and layouts meet only through
`ViewDefinition` / `UiProfile` and two registries, and `main.ts` no longer renders any
screen. The seam is compile-time rather than runtime, which is right for a single-file
bundle, but it fully holds only for *read-only* views — any view with inputs still needs
`main.ts` edits, and `types.ts` widens. The weak spot is not the layering but the
re-render model: a trusted-storage value can crash startup, every save replaces the DOM
two or three times and drops focus, and `data-keep` restoration is a string-built
selector with view-switch loss.

## The five questions, answered directly

| Question | Verdict |
|---|---|
| Views vs profiles separation | Good. Views never see profile ids or chrome; profiles consume registered views through `ShellInput`. One leak: the composition root still owns all input semantics. |
| Can a third party add a view/profile without touching `main.ts`? | A **profile**: yes, zero changes (register it in any imported module). A **read-only view**: yes, modulo `ui/views/index.ts` and the closed `View` union in `types.ts`. An **interactive view**: no — new `data-s`/`data-l` sections and ids need branches in `main.ts:311-369`. |
| Re-render cost and state preservation | CPU cost is negligible (305 KB single-file bundle, only the active view renders; briefing renders the active view twice). Interaction state is only partially preserved: `details[data-keep]` and the CSV textarea survive, focus, selection, scroll-within-panels, panel state across view switches, and `#csv-mode` do not. |
| `data-keep` selector safety | Latent failure. The id comes from the DOM and is interpolated into `querySelector` without escaping or validation; a third-party view emitting `data-keep="a'b"` throws inside `render()` and blanks the whole screen. Duplicate ids across views silently share state. |
| Can `localStorage` break the view in sandboxed hosts? | Access itself is correctly guarded (throw-on-getter is caught; then `store` is `null` and everything degrades). But the *parsed value* is trusted, and two shapes crash the app at module load, before any error UI exists: a stored `null` and a stored non-string `profile`. Verified with Node (see below). |

Verification performed: replicated `resolveUiConfig`'s parsing in Node against hostile
stored values — `"null"` throws `TypeError: Cannot read properties of null (reading 'density')`
and `{"profile":5}` throws `... .trim is not a function`. Confirmed there are no frontend
tests today (`code/test` and `backend/test` only) and that `frontend/dist/app.html` is
305,308 bytes.

## Strengths

1. **Contracts first.** `ui/types.ts` is small and opinionated: a view returns a section,
   a profile returns a screen, and `ShellInput` is the only thing a layout can reach. This
   is why `classic` and `briefing` can share five views untouched.
2. **Registries as the seam.** `Registry<T>` (`registry.ts:15-33`) is 20 lines and does
   exactly what is needed; registration at import time is honest about the single-file
   constraint instead of pretending there is a plugin loader.
3. **Pure, injectable config resolution.** `resolveUiConfig(search, store)` takes its
   inputs as arguments, so it is unit-testable without a browser — a good call that the
   repo has not used yet.
4. **Declarative event contracts.** Delegated `data-*` attributes plus ids let the shell
   replace `#app` wholesale without rebinding; no view attaches its own listener. This is
   the right trade-off for a string-returning render model.
5. **`brief()` is optional and defensive.** Profiles that do not want a summary ignore it;
   `profiles.ts:31-35` catches a throwing brief so one bad view cannot take down the shell.
6. **Escaping discipline.** Single-quoted attributes plus an `esc()` that also escapes `'`
   is consistent across views and shells; user and model data go through it.
7. **Accessibility intent is visible**: roving tabindex on the nav (`components.ts:31-38`),
   `aria-live` status, focus-visible rings, reduced-motion handling. The remaining gaps are
   small (see F9).
8. **The docs match the code.** `docs/UI_LAYER.md` and `key_decisions/2026-12-04-ui-layer.md`
   describe the actual contracts, including the acknowledged open questions. That is rare
   and it made this review cheap.

## Findings

### High

#### F1. A malformed saved preference crashes the app before it renders
`frontend/src/ui/config.ts:29-36` (call site `frontend/src/main.ts:38`)

```ts
let saved: Partial<UiConfig> = {};
try {
  saved = JSON.parse(store?.getItem(UI_STORAGE_KEY) ?? '{}') as Partial<UiConfig>;
} catch { saved = {}; }
const densityRaw = params.get('density') ?? saved.density;          // ← saved may be null
...
profile: (params.get('ui') ?? saved.profile ?? DEFAULT_UI.profile).trim() || ...  // ← profile may be a number
```

**Why it matters.** The `try` only guards parse errors, not shape. `JSON.parse('null')`
assigns `null` successfully, then `saved.density` throws; a stored `{"profile":5}` makes
`.trim()` throw. Both throws are outside any catch, and `resolveUiConfig` runs during
module evaluation (before `render()` has a chance to show the error message), so the result
is a blank resource in the host — exactly the failure mode the guarded-storage comment was
trying to prevent. The trigger is not hostile sandboxing but *stale or foreign data*:
another build, a hand-edited value, a future key migration, or another app on the same
origin in dev.

**Fix.** Validate the parsed value instead of casting it, and keep a whole-function
fallback:

```ts
function sanitize(raw: unknown): Partial<UiConfig> {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    profile: typeof o.profile === 'string' ? o.profile : undefined,
    density: o.density === 'compact' || o.density === 'comfortable' ? o.density : undefined,
  };
}

export function resolveUiConfig(search: string, store: Storage | null = defaultStorage()): UiConfig {
  try {
    const params = new URLSearchParams(search);
    let saved: Partial<UiConfig> = {};
    try { saved = sanitize(JSON.parse(store?.getItem(UI_STORAGE_KEY) ?? '{}')); } catch { saved = {}; }
    ...
  } catch { return { ...DEFAULT_UI }; }
}
```

Also normalize `profile` to a registered id here or in `render()` (see F6), so an unknown
id never leaks into the UI config.

#### F2. Every save re-renders the whole screen two or three times and drops focus
`frontend/src/main.ts:109-139` (render), `main.ts:60-63` (status render), `main.ts:282-370`
(change → `render()` then `save()`)

**Why it matters.** Editing a field follows this path: `change` handler mutates state and
calls `render()`; `save()`/`call()` sets `status = 'Saving...'` and calls `render()` again;
the response calls `accept()` → `render()` a third time. Each render replaces all of `#app`.
Consequences:

- The focused `<input>` is destroyed. Keyboard users lose their place after every committed
  edit and must Tab from the top; screen-reader users lose their position. This is the
  decisions log's open question #1, and it is the single most expensive interaction defect
  in the layer.
- Text selection and caret position in the CSV textarea and plain text fields are lost on
  any render (the value survives via `csvDraft`, the caret does not).
- The visual flash of three full swaps per edit is noticeable on the cap table (520-660 px
  wide rows, many nodes).

The CPU cost itself is fine: only the active view renders, the bundle is 305 KB, and core
maths are cheap. The problem is DOM identity, not throughput.

**Fix.** In `render()`, capture a locator for the active element before the swap, and
restore focus plus selection after it:

```ts
function locator(el: Element | null): string | null {
  if (!(el instanceof HTMLElement) || !root.contains(el)) return null;
  if (el.id) return `#${CSS.escape(el.id)}`;
  const d = el.dataset;
  if (d.s && d.k) return `[data-s='${CSS.escape(d.s)}'][data-k='${CSS.escape(d.k)}']`;
  if (d.l && d.i && d.k) return `[data-l='${CSS.escape(d.l)}'][data-i='${CSS.escape(d.i)}'][data-k='${CSS.escape(d.k)}']`;
  return null;
}
```

Capture `selectionStart`/`selectionEnd` for inputs and textareas, re-apply after the swap.
Then coalesce renders into one `requestAnimationFrame` and update the footer status text
via its existing `aria-live` node instead of re-rendering for `Saving...`. A stable
`<footer role='status'>` outside the swapped subtree also fixes the announcement problem
noted in F9.

### Medium

#### F3. Re-render state preservation is partial and the `data-keep` selector is unsafe
`frontend/src/main.ts:123-136` (scrape/restore), `frontend/src/ui/views/captable.ts:64`,
`frontend/src/main.ts:137-138`, `main.ts:279`

Four separate issues in one mechanism:

1. **Unescaped selector.** `root.querySelector(`details[data-keep='${id}']`)` interpolates
   `id` from `d.dataset.keep`. A third-party view that derives a keep id from data, and
   produces `'` or `]`, throws a `SyntaxError` inside `render()` — the unhandled throw
   blanks the app, with no error boundary (see F7). Today's ids are literals, so this is
   latent rather than live.
2. **State is scraped from the DOM, so it only covers the active view.** Open the cap-table
   editors, switch to Metrics, come back: the panel is closed. Users read that as lost work
   even though the data is intact.
3. **Duplicate ids share state silently.** Two views (or a view and the briefing wrapper)
   using `data-keep='csv'` will both reopen; `querySelector` also only restores the first
   match. Parallel agents writing views make a collision plausible.
4. **`#csv-mode` is not preserved at all.** It is a `<select>` with no `selected` attribute.
   If a render happens between choosing "Append" and clicking "Import CSV" — toggling
   density, switching view or layout, any save elsewhere — the mode silently resets to
   "Replace all". That is a data-loss footgun: the import replaces the holder table.

**Fix.** Move open-state out of the DOM: keep a module-level `Set<string>` of open
`data-keep` ids and update it from a capture-phase `toggle` listener (toggle does not
bubble). Validate ids (`/^[a-z0-9-]{1,64}$/`), namespace them per view
(`captable:csv`), and restore with `CSS.escape`. Preserve the import mode the same way as
the draft (`let csvMode: 'replace' | 'append'` restored in `render()`), or generalize both
into a `[data-draft]` contract so other views can use the mechanism.

#### F4. Interactive views still need `main.ts` and `types.ts` edits
`frontend/src/ui/types.ts:4` (closed `View` union), `frontend/src/main.ts:311-369`
(section branches), `main.ts:34-37` (`exitValue`, `csvDraft`), `main.ts:235-237`/`294`
(`#nv-*`, `#csv-*` ids)

**Why it matters.** The layer's stated goal is "all others as isolated as components".
Read-only views meet it. An interactive view today must: widen the `View` union, register
in `views/index.ts`, and teach `main.ts` a new `section` branch (as the cap table's
`exit`, `round`, `pipeline`, `runway|metrics`, `capTable` branches show), plus any new
element ids. Cap-table-specific state (`exitValue`) and CSV draft state already live in
the composition root. That is the one place the abstraction leaks, and it will keep
leaking with every new input-heavy view.

**Fix options, cheapest first.**

- Limit the claim in docs/README to "read-only views are drop-in", and list the exact
  `main.ts` edits an interactive view needs. Honest and zero code.
- Introduce a generic save pipeline: a view declares `saves: 'runway' | 'capTable' | ...`
  per field via `data-save`, and `main.ts` has one handler that maps `data-s`/`data-k` to a
  `save(section, patch)` call with per-section clamping supplied by a small table exported
  from `ui/event-lists.ts` (which already plays this role for runway lists). New views then
  add a clamping function, not branches.
- Add an action registry (`registerAction(name, handler)`) that views import; `main.ts`
  dispatches `data-act` through it and keeps only shell actions. This also lets a third
  party ship a profile with custom chrome controls without touching `main.ts`.
- Change `View` to `KnownView | (string & {})` (or just `string`) so third-party ids do not
  require editing `types.ts`; keep the union as `KnownView` for switch exhaustiveness.

#### F5. URL precedence is permanent, so an explicit switch can appear not to stick
`frontend/src/ui/config.ts:3-5, 33, 36`; `frontend/src/main.ts:155-170`

**Why it matters.** With `?ui=briefing` (demo and screenshot URLs, per `DEMO.md` and the
decisions log), clicking "Classic layout" persists `classic` to `localStorage` but does not
touch the URL. On reload, URL still wins and briefing returns. The same applies to
`?density=compact`. Users read this as "the layout switch doesn't save", and it makes the
demo URL sticky in a way that is invisible in the UI. There is also a smaller bug:
`params.get('density') ?? saved.density` treats `?density=` (empty) as "comfortable",
overriding a saved `compact`.

**Fix.** When the user switches explicitly, call `history.replaceState` to update or remove
the `ui`/`density` params (wrapped in try/catch — `replaceState` can throw in opaque-origin
sandboxes), so the visible URL and the choice agree; or read the URL only once as a seed
into `uiConfig` and never again. Either way, state the rule in `UI_LAYER.md`:
initial value vs. live preference.

#### F6. Profile switching: duplicated logic, unknown-id no-op, no direct choice
`frontend/src/ui/components.ts:41-44`; `frontend/src/main.ts:155-165`; `profiles.ts:54-55`

**Why it matters.**

- The "next profile" computation exists twice (`uiTools` and the click handler). They agree
  today; they will diverge the first time someone adds ordering or skipping.
- If the stored or URL profile is unregistered (renamed, removed, typo), `findIndex` returns
  `-1`, so `list[(−1+1)%n]` is `profiles[0]`. The button then says "Classic layout" while
  the screen is already classic; clicking reports "Layout: Classic" and visibly does
  nothing. First impression: broken button.
- With three or more profiles, cycling means up to N clicks and no way to see what exists.
- `components.ts:42` returns `''` when fewer than two profiles exist, which also hides the
  density toggle — the two controls are independent and density is useful even with one
  layout.

**Fix.** One helper, e.g. `nextProfile(profiles, id)` in `components.ts` (returns the first
when `id` is unknown), used by both; normalize `uiConfig.profile` to a registered id in
`render()` before passing it down; split the `< 2` guard so density stands alone; at three
or more profiles render a `<select>` or chips instead of a cycle.

#### F7. One throwing view blanks the entire screen
`frontend/src/ui/profiles.ts:16-19` (classic) and `profiles.ts:43` (briefing); contrast
`profiles.ts:31-35` where `brief` is guarded

**Why it matters.** The `brief` path is wrapped in try/catch, but `render()` is not. Any
exception in a third-party view — a `null` from an unexpected workspace shape, a bad
selector like F3, a math edge case in `computeCapTable` that its own `try` misses — takes
down the header, navigation, footer and every other view. That is the opposite of
"isolated components": the failure blast radius is the whole resource. It also makes F3's
selector risk a blank-screen risk rather than a missing-panel risk.

**Fix.** A `safeRender(view, state, ctx)` helper in `components.ts`:

```ts
export function safeRender(v: ViewDefinition, s: State, c: UiContext): string {
  try { return v.render(s, c); }
  catch (err) {
    return `<p class='g-poor'>This view could not be drawn: ${esc(err instanceof Error ? err.message : String(err))}</p>`;
  }
}
```

Use it in both profiles. Optionally render the error only with `esc` and a generic message
in production.

#### F8. `tile()` interpolates `tone` unescaped
`frontend/src/ui/components.ts:9-10`; `frontend/src/ui/types.ts:43-44`

**Why it matters.** `tile(label, value, sub, tone)` escapes label, value and sub, then does
`<b class='${tone}'>`. `BriefStat.tone` is a plain `string` documented as "a `g-*` tone
class", so the type system invites a third-party brief to pass something computed. Today
every tone is a code literal, so this is latent — but it is the one unescaped interpolation
in the shared helpers, and it sits exactly where extension is expected.

**Fix.** `class='${esc(tone)}'`, or whitelist `/^g-(great|good|ok|poor)$/` and drop anything
else. The whitelist is preferable: a typo'd tone should fail visibly, not silently produce
an inert class.

### Low

#### F9. Papercuts worth batching into one cleanup pass

- **Unknown `state.view` renders silently** (`main.ts:45, 149`; `profiles.ts:15, 28`). No
  validation against the registry; the fallback to `views[0]` leaves every nav button with
  `aria-current='false'` (`components.ts:35`) and no visible active tab. Also the
  `views.find(...) ?? views[0]` lookup is duplicated in both profiles — extract
  `activeView(views, state)`.
- **Brief errors are swallowed** (`profiles.ts:31-35`). A brief that throws looks identical
  to a view without a brief. `console.warn` in dev, or surface a muted line.
- **Status announcements are unreliable** (`components.ts:26-28`). The `role='status'`
  region is a fresh node after every render; some screen readers will not re-announce a
  replaced live region. Keep one persistent status node outside the swapped subtree and set
  `textContent`.
- **Nav semantics** (`components.ts:31-38`). Roving tabindex is implemented correctly, but
  the buttons are not `role='tab'`/`tablist` and use `aria-current='page'`; either adopt tab
  semantics with `aria-selected` and a `tabpanel`, or drop the custom arrow handling in
  favour of ordinary buttons/links. As written it is a custom pattern announced as
  navigation, which is usable but imprecise.
- **Silent registry replacement** (`registry.ts:18-20`). Re-registering an id is a feature
  (override), but import-order-dependent overrides of a built-in view are hard to debug;
  a dev-only `console.warn` when replacing is cheap.
- **Out-of-order save responses can flash stale state** (`main.ts:54-78`). Responses are
  applied unconditionally via `accept()`; two quick edits can resolve out of order and the
  older workspace overwrites the newer optimistic view until the next response. A monotonic
  request id, ignoring responses older than the last applied, is enough.
- **`uiConfig` key is unversioned** (`config.ts:13`). `founderkit.ui` persists forever; a
  future shape change should bump to `founderkit.ui.v2` or migrate through `sanitize`
  (F1). Cheap insurance.

## Decisions to reconsider

### 1. Config precedence: URL > localStorage > defaults
**Now:** the URL always wins, is never rewritten, and there is no "session override" layer.

**Reconsider because:** it makes explicit switches look broken when any `?ui=`/`?density=`
is present (F5), and the invisible stickiness is confusing in a demo-driven repo.

**Options:** (a) URL > *current session choice* > storage > defaults — read the URL once into
memory, then ignore it; (b) keep precedence but `history.replaceState` on every explicit
switch so the URL reflects the choice. (b) keeps deep links meaningful and is the smaller
change; wrap it for sandboxed origins.

**Recommendation:** (b), plus the empty-string `?density=` guard.

### 2. Profile cycling as the only switch
**Now:** a single button that advances to the next registered profile; unknown ids no-op
(F6).

**Reconsider because:** it does not scale past two, hides the set of available layouts,
and its correctness depends on two copies of the same modulo arithmetic.

**Options:** keep cycling for two profiles (label with destination, as now); switch to a
segmented control or `<select>` at three or more; always render a direct picker if profile
count exceeds two. Normalize unknown ids first.

**Recommendation:** keep two-profile cycling, but extract `nextProfile()` and normalize the
current id. Add the direct picker only when a third real profile exists — which matches the
decisions log's own "stop at two until a use case appears".

### 3. The `brief()` contract
**Now:** an optional summary (`headline`, `sub`, up to four stats) used only by `briefing`;
each view computes its brief independently from its render, and `runway`/`pipeline`/
`metrics` do duplicate core calls.

**Reconsider because:** two code paths that must agree about the same numbers are a drift
bug waiting to happen (formatting or filtering changes in one and not the other), and in
`briefing` the active view's simulation runs twice (`profiles.ts:32` and `:43`) plus
`runwayScenarios`. The "up to four" limit is prose only.

**Options:** (a) a `derive(state, ctx)` method returning the view's model, memoized per
render, consumed by both `render` and `brief`; (b) leave it and add a parity test (see test
list); (c) drop `brief` until a second consumer exists.

**Recommendation:** (a) if a third brief consumer appears; until then (b) — a parity test is
cheaper than a refactor and catches the actual failure mode. Enforce the stat cap in
`tile`/the briefing profile if it matters visually.

### 4. No runtime plugin loading
**Now:** registration is code; every view/profile is bundled; rebuilding is required.

**Reconsider because:** it is the right call for a 305 KB single-file resource inside a
sandboxed iframe — no filesystem, no trusted module channel, and string-keyed manifests
would lose TypeScript. But the word "pluggable" invites the wrong expectation in docs and
in `registry.ts:7-10`.

**Options:** keep as is; make the compile-time nature explicit at the top of
`UI_LAYER.md` (it mostly is) and in the README; if hosted third-party UI is ever a goal,
the registry is already the correct seam and a future loader only needs to call
`register()`.

**Recommendation:** keep. Add one sentence to the decision log: "pluggable = compile-time
extension; runtime loading is out of scope until the host offers a module channel." Pair
with the `View` union widening from F4 so third-party modules do not have to edit shared
contracts.

### 5. Single global layout, per-device storage
**Now:** one active profile for the whole app; UI preferences live in `localStorage`, never
in the workspace.

**Reconsider because:** it is correct (presentation is not company data), but "per device"
means a founder's layout choice follows the *host iframe partition*, not the person — a
different host or a cleared sandbox resets it silently. That is acceptable; it should just
be documented as expected. A future "remember across devices" would need an explicit,
opt-in account-level setting, not the workspace JSON.

**Recommendation:** keep; document the reset behavior in `UI_LAYER.md` so it is not filed as
a bug.

## What to test next

No frontend tests exist today. Ordered by value per effort:

1. **`resolveUiConfig` unit tests** (pure function, no DOM — highest return). Cases: empty
   search and empty store; URL beats stored; stored beats default; invalid density; empty
   `?density=`; stored `null`; stored `{"profile":5}`; stored `[]`/`"briefing"`/`true`;
   unknown profile id; a `Storage` stub whose `getItem`/`setItem` throw. Assert the return
   is always a valid `UiConfig` and never throws.
2. **`sanitize`/`persistUiConfig` round-trip**: persist then resolve returns the same
   config; a throwing `setItem` is swallowed.
3. **`Registry` tests**: `list()` preserves insertion order; re-register keeps position and
   replaces; `get`/`has` for absent ids.
4. **Render smoke tests** (happy-dom or jsdom, import `ui/views` + `ui/profiles`):
   - every registered view renders against an *empty* workspace and the sample workspace
     without throwing and without the string `undefined` in the output;
   - every `data-view` emitted by nav and overview cards exists in the registry;
   - classic and briefing shells contain exactly one active tab.
5. **Brief parity**: for each view with a `brief`, assert the headline/stats agree with the
   corresponding values in `render` for the sample workspace (guards decision #3).
6. **Escaping matrix**: put `'`, `<script>`, backticks, `&` into company name, holder name,
   investor name, SAFE investor, CSV draft; render all views and both profiles; assert no
   raw `<script>` or attribute break. Include `tile()` with a hostile tone until F8 is fixed.
7. **Re-render preservation** (after the fixes): change a field → the same element is
   focused with the same selection; open `data-keep` panels survive a render; opening the
   CSV panel, switching to Metrics and back keeps it open; the CSV draft *and mode* survive
   a density/profile toggle.
8. **Selector safety**: a view registering `data-keep="a'b"` does not throw in `render()`
   (currently expected to throw — add the test first and let it fail to prove F3).
9. **Focus/keyboard**: arrow keys cycle tabs, Home/End jump, focus stays on the active tab;
   Tab order follows the document; the density/profile buttons are reachable on mobile
   width.
10. **View failure isolation** (after F7): a view whose `render` throws shows an inline
    error and leaves nav usable; a throwing `brief` shows no summary and does not break the
    full view.
11. **Profile switch edge cases**: unknown stored profile renders classic, body dataset is
    `classic`, and the switch button moves to a real profile in one click; with three test
    profiles, cycling returns to the start.
12. **Build guard**: after `npm run build`, grep `frontend/dist/app.html` for `import(` /
    dynamic chunks to catch an accidental runtime-import dependency creeping into the
    single-file contract.
13. **Manual host pass**: run `infra/dev-host/serve.mjs`, open `?ui=briefing&theme=dark`,
    edit a numeric field with the keyboard only, and check focus and announcement with
    VoiceOver/NVDA — this is the acceptance test for F2 and F9.

## Suggested order of work

F1 (one small function, prevents blank screens) → F2 (focus restore; the interaction win) →
F3 (state set + escape; enables reliable testing) → F7 (safeRender; contains future
breakage) → F8/F5/F6 (small, independent) → F4 (only if interactive third-party views are a
real goal) → F9 batch.

## Appendix: verification notes

- `node` reproduction of `resolveUiConfig` parsing: stored `"null"` → `TypeError: Cannot
  read properties of null (reading 'density')`; stored `{"profile":5}` → `TypeError:
  (...).trim is not a function`. Both are uncaught in the current code path.
- `frontend/dist/app.html`: 305,308 bytes, single file — re-render CPU cost is not a
  concern at this size.
- Test inventory: `code/test/{core,csv}.test.ts`, `backend/test/{store,http.e2e,server.e2e}
  .test.ts`; nothing covers `frontend/`.
- `docs/UI_LAYER.md` and `key_decisions/2026-12-04-ui-layer.md` were used to check
  intent against implementation; they are accurate, including the self-reported open
  questions, which this review independently confirms.
