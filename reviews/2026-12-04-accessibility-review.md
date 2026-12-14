# Accessibility review — FounderKit view

**Date:** 2026-12-04
**Scope:** `frontend/src/main.ts`, `frontend/src/ui/components.ts`, `frontend/src/ui/profiles.ts`, `frontend/src/ui/views/*.ts`, `frontend/src/style.css`, `frontend/app.html`
**Method:** source-level review. Contrast ratios computed with the WCAG 2.x relative-luminance formula against the actual theme tokens; geometry (target sizes) computed from the CSS box rules. No live browser / screen-reader session was run — anything below marked "verify" should be re-checked with VoiceOver + Safari and NVDA + Firefox before closing an issue.
**Target:** WCAG 2.2 AA.

---

## Summary

| # | Finding | Severity |
|---|---------|----------|
| H1 | Any edit re-renders the whole view via `innerHTML` and drops focus to `<body>` | **High** |
| H2 | Overview shortcut cards are click-only `<div>`s — unreachable and inoperable by keyboard | **High** |
| H3 | Light-theme grade tones `--ok` and `--great` fail 4.5:1 where used at body size | **High** |
| H4 | The status live region is re-created on every render — save/import/error announcements are unreliable | **High** |
| M1 | Roving tabindex on a plain `<nav>` — non-active tabs are hidden from Tab users with no tab semantics | Medium |
| M2 | Row editors: every row's fields expose identical accessible names ("Shares" × N) with no row context | Medium |
| M3 | Form errors live only in the footer, are not associated with fields; empty number commits 0 silently | Medium |
| M4 | Add-investor form: placeholder-only visible labels, Enter does not submit | Medium |
| M5 | Tables have no `<caption>`/`aria-labelledby`; one empty `<th>`; holder column is `<td>` not `<th scope='row'>` | Medium |
| M6 | Horizontally scrolling regions are not keyboard-scrollable | Medium |
| M7 | Control boundary contrast (input borders) ≈ 1.2:1 — below the 3:1 non-text minimum (WCAG 1.4.11) | Medium |
| M8 | Info available only via `title` hover tooltips (metric formulas, scenario descriptions) | Medium |
| M9 | Destructive delete: small `×` target, no confirm/undo, generic label | Medium |
| M10 | View switches announce nothing and move no focus; no `<main>` landmark | Medium |
| L1 | `<details>` summaries are ~19 px tall (below the 24 px minimum target) | Low |
| L2 | Touch targets are 32 px — pass WCAG 2.5.8 (24 px) but under the 44 px platform guidance | Low |
| L3 | Overview heading level skips h1 → h3 | Low |
| L4 | `::placeholder` color is UA default (≈4.6:1 light); no token | Low |
| L5 | Autoplay demo ignores `prefers-reduced-motion` for content switching (recording mode only) | Low |
| L6 | Unstyled inputs in the runway event rows (UA font/border, inconsistent with the rest) | Low |
| L7 | `document.title` never changes with the active view | Low |
| L8 | `Home`/`End`/arrow handler does not skip when modifier keys are held | Low |

**Already good (keep):** visible `:focus-visible` ring system including an inset variant for scroll containers (`style.css:157–178`); reduced-motion handling for the blink cursor and the fade transition (`style.css:130–133`); `aria-label` on the cash chart (`runway.ts:40`) and on every stage select (`pipeline.ts:24`); grade tones are *never color-only* — the grade word is printed next to the number (`metrics.ts:16`); native `<details>` for every collapsible editor; `aria-current` kept in sync with the active tab; `<html lang='en'>` and a correct viewport meta (`app.html`).

---

## High

### H1 — Editing any field re-creates the DOM and drops keyboard focus

**Where:** `frontend/src/main.ts:109–139` (the `render()` function; `root.innerHTML = profile.shell(...)` at line 126), driven by the `change` handler `main.ts:277–370` — e.g. `main.ts:325`, `339`, `353`, `358`, `362`, `367` — and by `add-row`/`del-row` (`main.ts:219`, `231`), the stage `<select>` (`main.ts:303` → `call()` → `accept()` → `render()` at `main.ts:51`), and both status-only renders inside `call()` (`main.ts:60–62`, `70`).

**Evidence:** every mutation path replaces the entire app subtree. `render()` restores open `<details>` panels (`main.ts:122–136`) and the CSV textarea draft (`main.ts:137–138`) — nothing else survives. The focused element is destroyed along with the DOM.

**User impact — this is the single biggest accessibility defect in the view:**

- Type a value in "Cash in bank today" and press **Tab**: `change` fires → full re-render → focus lands on `<body>`, and the next Tab restarts at the top of the page. Tab-through-entry of the Runway assumptions or the cap-table grid is effectively impossible.
- `<input type='number'>` commits `change` on every spinner click and every ArrowUp/ArrowDown step (Chrome). So keyboard users can't step a number more than one increment — after the first press the input is gone.
- Changing a pipeline stage in the `<select>` immediately saves and re-renders; focus is lost on every stage change. (Verify the exact caret/focus behaviour per browser; the direction of the failure is consistent.)
- Every save also renders **twice** ("Saving..." then "Saved", `main.ts:60–71`), so a save drops focus twice and the whole UI flickers.
- Pointer users who tabbed into a horizontally scrolled region (`list.cap`) also lose the scroll offset of those containers, because the nodes are new.

**Fix (front-end patch, ~30 lines; no architecture change):** capture and restore the focus target around the `innerHTML` swap in `render()`:

```ts
const focusKeyOf = (el: HTMLElement | null): string | null => {
  if (!el || !root.contains(el)) return null;
  if (el.id) return `#${CSS.escape(el.id)}`;
  const d = (el as HTMLElement).dataset;
  if (d.l && d.i !== undefined && d.k) return `[data-l='${d.l}'][data-i='${d.i}'][data-k='${d.k}']`;
  if (d.s && d.k) return `[data-s='${d.s}'][data-k='${d.k}']`;
  if (d.inv) return `[data-inv='${CSS.escape(d.inv)}']`;
  return null;
};

function render(): void {
  const active = document.activeElement as HTMLElement | null;
  const key = focusKeyOf(active);
  const sel = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
    ? { start: active.selectionStart, end: active.selectionEnd, dir: active.selectionDirection } : null;
  // ... existing render body ...
  if (key) {
    const again = root.querySelector<HTMLElement>(key);
    if (again && sel?.start != null && again instanceof HTMLInputElement) {
      again.focus();
      try { again.setSelectionRange(sel.start, sel.end, sel.dir ?? undefined); } catch { /* number inputs throw */ }
    } else again?.focus();
  }
}
```

Plus two specific behaviours the generic restore can't cover:

- After a row is **deleted**, move focus to the "same field of the next row" (or the `+ Add` button when the last row went away).
- After a tab is activated by **Enter/Space or click** (`main.ts:148–153`), refocus `[data-nav] [data-view='…']` — the arrow-key path already does this (`main.ts:274`); Enter does not, so the two ways of switching tabs behave differently.
- Split status updates out of `render()`: a tiny `setStatus(msg)` that writes text into a persistent live region and the footer span (see H4) removes the "Saving…"/"Saved" re-renders entirely and with them two of the three focus drops per save.

**Longer term:** re-render only the changed section (keep stable wrappers, patch `textarea.value`-style for dynamic regions), or adopt a keyed diff. Either removes the class of bug rather than patching each occurrence.

---

### H2 — Overview shortcut cards are not keyboard reachable

**Where:** `frontend/src/ui/views/overview.ts:72–78` renders `<div class='card' data-view='runway'>…`; the click handler `main.ts:145–154` treats any `[data-view]` as navigation; `.card[data-view] { cursor: pointer }` at `style.css:61`.

**Evidence:** the card is a `div` with no `tabindex`, no `role`, no key handler. It is not in the tab order and cannot be activated by any keyboard input.

**User impact:** the four cards are the primary navigation shortcut on the first screen ("one card per area"). Keyboard and switch users cannot use them; the only route is the tab row above, which duplicates the destination — so the page is *usable*, but the most prominent interactive element on the screen silently does nothing for them. WCAG 2.1.1 failure.

**Fix:** make each card a real link/button. Cleanest: `<a class='card' href='#' data-view='runway'>` (the existing delegated handler already handles clicks; add `ev.preventDefault()`), styled as now. The `href` gives tab order, Enter activation, a focus ring via `a:focus-visible` (add to the existing rule at `style.css:158`), and correct "link" semantics. Alternative: `role='button' tabindex='0'` + an Enter/Space keydown branch in the delegated handler — more markup, less semantics. Do **not** put the `<h3>`/`<b>` inside a `<button>` if you care about heading navigation; the link is the better fit.

---

### H3 — Light-theme grade tones fail 4.5:1 where they carry body-size text

**Where:** tokens `--great: #0f8a5f` (`style.css:8`) and `--ok: #b7791f` (`style.css:10`); class rules `style.css:66–69`. Usages that fail:

| Usage | Size / weight | Contrast on `--panel #f6f7f9` | Contrast on `--bg #ffffff` | Required |
|---|---|---|---|---|
| `g-ok` "Needs a follow-up …" — `pipeline.ts:23` | 13 px normal | **3.40** | 3.64 | 4.5 |
| `g-ok` / `g-great` runway + metric values on overview cards — `overview.ts:56`, `74`, `42` | 14 px bold | **3.40** / **4.06** | 3.64 / 4.36 | 4.5 |
| `g-great` "+$…" raised amount in the monthly table — `runway.ts:55` | 13 px normal | — | **4.36** | 4.5 |

What *does* pass: `--good: #2f7d32` (4.78 / 5.12) and `--poor: #c92a2a` (5.09 / 5.46); the 20 px bold `.tile b` values (`.tile b` in `metrics.ts:16`, runway/overview tiles) qualify as large text (≥ 18.66 px bold) and pass the 3:1 large-text threshold — but only barely at `--ok` = 3.40, with no margin. The whole dark palette passes comfortably (`g-great` 8.41, `g-good` 7.84, `g-ok` 8.05, `g-poor` 6.96 on `#1e2128`), so only the light theme needs a change.

**User impact:** the amber "ok" state — the one used for "needs attention / stale / follow-up" warnings — is the least legible text on the page for low-vision users in light mode, and it is the status most likely to be missed. WCAG 1.4.3 failure for small text.

**Fix:** keep the hue, drop the lightness (verified values):

- `--ok: #8a5a00` → 5.53 on panel, 5.93 on white.
- `--great: #0b7a52` → 5.00 on panel, 5.36 on white.

`--good` and `--poor` can stay. Because the grade word is already printed (`metrics.ts:16`) and the stale/overdue cards carry explicit sentences (`pipeline.ts:22–23`), no information is carried by color alone, so changing the tokens is safe and low-risk. If you'd rather keep the brighter tones for the big tile numbers, split the token: `--ok-text` (accessible) for small text, `--ok` for large/decorative use — but one token with the darker value is simpler and still looks right next to `--great`.

---

### H4 — The save/import live region is recreated on every render, so announcements are unreliable

**Where:** `frontend/src/ui/components.ts:26–28`:

```ts
return `<footer><span role='status' aria-live='polite'>${esc(status)}</span>…</footer>`;
```

This string is inside the `root.innerHTML` swap at `main.ts:126`, so each render replaces the live-region node itself.

**Evidence / mechanics:** assistive technology announces a live region when its *content changes while the region exists*. A brand-new `role='status'` node inserted into the document already containing text is not reliably announced (browsers/AT differ; Chrome + VoiceOver commonly stay silent, Firefox with NVDA is inconsistent). On top of that, `call()` renders "Saving..." then "Saved" (`main.ts:60–71`), so both messages are inserted as new nodes. Result: saves, CSV imports, validation errors and connection failures are all announced *sometimes* — which is worse than never, because it makes the behaviour untrustworthy.

Additionally, import success in MCP mode only ever says "Saved" (`main.ts:70`): the demo path composes "Imported N shareholders; M rows skipped" (`main.ts:204`) but the server path discards the import result, so there is no count to announce even when the region does fire.

**User impact:** screen-reader users get no dependable confirmation that an edit was saved (or that it failed), and no count after an import — core feedback for a data-entry tool.

**Fix:**

1. Create **one persistent** region at boot, outside the re-rendered tree, e.g. in `main.ts` after `const root = …`:

```ts
const live = document.createElement('div');
live.id = 'sr-status';
live.setAttribute('role', 'status');
live.setAttribute('aria-live', 'polite');
live.className = 'sr-only';
document.body.appendChild(live);
export function announce(msg: string): void {
  live.textContent = '';                       // reset so identical repeats re-announce
  requestAnimationFrame(() => { live.textContent = msg; });
}
```

and add an `.sr-only` utility to `style.css` (there is none today).

2. Remove `role='status'` from the footer span (keep it as the visible text), and call `announce(status)` from `setStatus()` (see H1) — never from inside the `innerHTML` swap.
3. Compose a real message for imports: use `res.structuredContent` in `call()` to announce "Imported 12 shareholders, 2 rows skipped" (the core parser already returns counts in demo mode at `main.ts:204`).
4. For errors, still announce *and* attach inline field messaging (see M3).

---

## Medium

### M1 — Roving tabindex without tab semantics hides the other tabs

**Where:** `components.ts:31–38` (`nav data-nav aria-label`, buttons with `tabindex` 0/−1, `aria-current`), key handler `main.ts:255–275`.

**What works:** ArrowLeft/ArrowRight wrap, Home/End jump, the active tab is the only one in the Tab order and is refocused after arrow navigation (`main.ts:274`). This is a correct roving-tabindex implementation.

**What's wrong:** the container is announced as a **navigation landmark**, not a tab list. Nothing tells the user that there are five buttons or that arrows move between them; from the AT's point of view the nav contains exactly one focusable item. Screen-reader users who Tab to the active tab and then Tab again skip straight past the nav and may never discover the other views by keyboard.

**Fix (pick one):**

- Recommended — adopt the WAI-ARIA Tabs pattern: `role='tablist'` on the nav (or keep the nav landmark and put the tablist inside it), `role='tab'` + `aria-selected` on each button, and wrap the view body in `role='tabpanel'` with `aria-labelledby` pointing at the active tab. Arrow keys + roving tabindex are then exactly what is expected, and "1 of 5" is announced.
- Or keep the plain nav and drop the roving tabindex (all buttons tabbable; `aria-current` continues to mark the active one). Less elegant, zero discovery risk.

Either way, `aria-current="false"` on inactive tabs can be dropped (only emit the attribute on the active one).

### M2 — Row editors expose identical accessible names per row

**Where:** holders `captable.ts:46–49` (`aria-label='Holder name'`, `'Holder kind'`, `'Shares'`, `'Remove holder'`), SAFEs `captable.ts:84–89`, event rows `runway.ts:81–84` (`'${title} month'`, `'${title} role'`, `'Remove row'`).

**Impact:** with five shareholders a screen reader reads "Shares, spin button" five times in a row; the user cannot tell which row they are editing, and "Remove holder" ×5 gives no hint of *whom* they are about to delete. (The inputs are also `<label>`-wrapped with visible text, but the `aria-label` **overrides** the wrapped label — so the visible "Name"/"Kind"/"Shares" text is not what is announced, which also strains WCAG 2.5.3 Label in Name for speech-input users.)

**Fix:** wrap each row in `<fieldset class='row …'><legend class='sr-only'>Shareholder 1: Ada Lovelace</legend> … </fieldset>` (or use `role='group'` + `aria-labelledby` to a row-label span), drop the redundant `aria-label`s from controls that are inside labels, and make delete labels specific: `aria-label='Remove shareholder Ada Lovelace'`, `aria-label='Remove SAFE from Northwind Ventures'`, `aria-label='Remove hire row 2'`. If you don't want per-row fieldsets in the grid, append row context to the name: `aria-label='Row 2, shares'`.

### M3 — Errors are footer-only, unassociated, and number inputs zero silently

**Where:** `main.ts:314–317` ("A name can't be empty."), `main.ts:189–193` ("Paste a CSV …"), `main.ts:287–290` (file > 1 MB), `main.ts:238` (Add with empty name: **silent return, no feedback at all**), `main.ts:344–346` (number fields: `Number('')` is `0`, `Number.isFinite(0)` passes → clearing a field and leaving it silently commits `0`).

**Impact:** the message appears at the bottom of the page in muted gray, not next to the field, with no `aria-invalid`, no `aria-describedby`, no focus move. A screen-reader user edits a name, hears nothing, and doesn't know the save was rejected; a sighted keyboard user must hunt for the reason. Clearing a numeric field and tabbing away silently replaces the value with 0 — an unrecoverable data error with no announcement (ties into H1: they also lose focus, so they may not notice the change).

**Fix:**
- Track a per-field error map in state; render `aria-invalid='true'` on the field, an inline `<p id='err-<id>' class='g-poor' role='alert'>` directly below it, and `aria-describedby='err-<id>'` on the input.
- On error, focus the first invalid field (`.focus()`) — this needs the focus-restore work from H1, and it also means H1's restore must not fight a deliberate focus move; let the error path win.
- Treat empty numeric input as invalid (keep the old value, show "Enter a number, or 0"), not as 0.
- Surface the silent Add-investor case with an inline error.

### M4 — Add-investor form: placeholder-only labels and no Enter-to-submit

**Where:** `pipeline.ts:44–50`; handler `main.ts:234–252`.

**Evidence:** the three inputs get their visible labels only from `placeholder` and rely on `aria-label` (names exist, so this is not a hard 4.1.2 failure), but: placeholders disappear on input; there is no `<form>` or keydown handling, so pressing Enter after typing a name does nothing; and "required" is only stated inside the placeholder text.

**Fix:** give the inputs visible `<label>` text (or keep accessible labels but add persistent helper text); wrap the row in `<form>` and handle `submit` (or add an Enter keydown on the group) so Enter adds the investor; mark the name input `required` and show the M3 inline error if empty. After a successful add, move focus to the new card's stage select or back to the name input, and announce "Added {name} to Target."

### M5 — Table semantics: captions, empty header, row headers

**Where:** ownership `captable.ts:175`, SAFEs `captable.ts:36–37`, exit payouts `captable.ts:181`, monthly detail `runway.ts:59–60`, scenarios `runway.ts:185`.

**Evidence:** `scope='col'` is used correctly everywhere — good. But:
- No table has a `<caption>` or `aria-labelledby`; the preceding `<h2>` gives visual context that is not programmatically associated. A screen reader in table mode gets "table, 5 columns, 6 rows" with no name, and with several tables in sequence the user can't tell which is which.
- The ownership table has an **empty `<th scope='col'>`** for the bar column (`captable.ts:175`).
- The holder name is a `<td>` in every table; it is the row label, so it should be `<th scope='row'>` for row-header navigation.
- The bar cell contains only an empty `<span class='bar'>` — read as a blank cell.

**Fix:** add `id`s to each `<h2>` and `<table aria-labelledby='…'>`, or a visually hidden `<caption>`. Make the bar column header `<th scope='col'><span class='sr-only'>Share</span></th>` and `aria-hidden='true'` the bar span (the After % already carries the number). Convert holder/name cells to `<th scope='row'>` (they'll need the existing `td:first-child` styling; scope them with `th[scope='row']`). Optionally wrap the header row in `<thead>` and body in `<tbody>` for older AT.

### M6 — Horizontally scrolling regions aren't keyboard-scrollable

**Where:** `.scroll` (`style.css:81`) used at `captable.ts:36`, `175`, `181` and `runway.ts:59`, `185`; `.list.cap` (`style.css:99`) at `captable.ts:55`, `95`.

**Evidence:** `overflow-x: auto` containers are focusable-by-Tab only in recent Chrome (≥ 130) and still not everywhere; arrows only scroll them once focused. Firefox and Safari require a tabindex. The cap-table editors deliberately scroll sideways (`min-width: 520px/660px` rows, `style.css:100–101`).

**Fix:** add `tabindex='0'` and `role='region'` + a specific `aria-label` ("Ownership table, scrollable", "Shareholders editor, scrollable") to each scroll container. The existing `.list.cap button:focus-visible { outline-offset: -2px }` rule (`style.css:176–178`) shows the clipping issue was already considered; extend the reasoning to the container itself. Note this adds stops to the Tab order — acceptable when the container is labelled, and only on containers that actually overflow (optionally toggle `tabindex` in JS when `scrollWidth > clientWidth`).

### M7 — Control boundary contrast below 3:1 (WCAG 1.4.11)

**Where:** `style.css:72` — inputs/selects use `border: 1px solid var(--line)` with `background: var(--bg)`.

**Measured:** light theme `--line #e2e5ea` against panel `#f6f7f9` = **1.18**, against white = **1.26**; the input's own background `#ffffff` against the panel = **1.07**. Dark theme `--line #2e323b` on `#1e2128` = **1.25**. That is far below the 3:1 required to identify the control boundary. The fields inside cards (cap-table editors) are especially ambiguous: white-on-near-white rectangles with a barely-visible hairline.

**Fix:** introduce a `--line-strong` used for form-control borders: light ≈ `#858d99`–`#8a919c` (≈ 3:1 on white and on panel; verify the final value), dark ≈ `#6b7280` (3.33 on panel, 3.71 on bg). Keep `--line` for decorative separators and tile borders where the tile edge isn't load-bearing. Leave `input:focus-visible` as is — the accent ring already exceeds 3:1.

### M8 — Core information only in `title` tooltips

**Where:** metric formula on the tile — `metrics.ts:15` (`<div class='tile' title='${x.formula}'>`), plus the instruction "hover a tile for its formula and benchmark" (`metrics.ts:24`); scenario descriptions — `runway.ts:122` (`<td title='${sc.description}'>`); layout-switch descriptions — `components.ts:46–47`.

**Impact:** `title` content is unavailable to keyboard users (the elements aren't focusable), unreliable for screen readers, and absent on touch. The metrics instruction explicitly teaches a mouse-only interaction. WCAG 1.4.13 (content on hover/focus) expects such content to be reachable by keyboard and dismissible; here it's simply out of reach.

**Fix:** render the formula and benchmark as visible or visually-hidden text inside the tile (the benchmark is already visible in `<small>`, add the formula in a `sr-only` span), or make each metric a `<details>`/disclosure. Reword the hint to "grades are rules of thumb; the formula is in the tooltip on hover or focus" only if you also make tiles `tabindex='0'`. For the scenario table, put the description in a second line inside the `<td>` (small, muted) instead of `title`.

### M9 — Destructive delete: small target, no confirmation or undo

**Where:** `captable.ts:49`, `captable.ts:89`, `runway.ts:84`; hit area from `style.css:114` (`.row button { padding: 4px 8px }`) — roughly 30×26 px on desktop, 32 px tall on phones.

**Impact:** the `×` sits directly beside the Discount % / amount inputs (`saferow` grid, `style.css:107`), so a slightly-off tap deletes a SAFE and re-saves immediately. There is no confirm step and no undo; in a real workspace the save goes straight to the server. (Aria-label exists; specificity is covered in M2.) Alongside the "A name can't be empty" path (M3) this is the most likely way to lose data by accident.

**Fix:** minimum 44×44 touch target on narrow screens (`style.css:198` sets 32 px — bump the delete buttons specifically), keep the icon but enlarge the padding; add a 5-second "Deleted. Undo" toast (which also gives the live region something useful to say), or at minimum a confirm on delete when the row has data (name + non-zero amount/shares).

### M10 — View changes are silent; no `<main>` landmark

**Where:** view switch by tab `main.ts:148–153` / arrows `main.ts:255–275`; shells `profiles.ts:17–19` and `47–50`; entry `frontend/app.html:10` (`<div id='app'>` only).

**Impact:** after switching views, focus stays on the tab (arrows) or drops to body (click), and nothing announces "Runway view" — a screen-reader user who activated a tab hears nothing change. The page has `header`/`nav`/`footer` landmarks but no `main`: landmark navigation jumps from header straight to content with no "main" entry, and "skip to content" becomes unnecessary but the main-region affordance is also missing.

**Fix:** wrap the view body in `<main id='view-main' tabindex='-1'>` in both profiles (the shells already own this composition), and on view change either move focus to the view's `<h2>`/`<h1>` (`tabindex='-1'`, `.focus()`) or update the persistent live region with "Runway view". Set `document.title = 'FounderKit — ' + active.label`. The `<main>` needs `tabindex='-1'` only if you focus it; focusing the heading is the better-known pattern.

---

## Low

### L1 — `<details>` summaries are ~19 px tall
`style.css:96` (`details.detail summary`, 13 px × 1.45 = 18.85 px) and `style.css:145` (`details.full-view > summary`). Below the 24 px minimum target (WCAG 2.5.8), though the wide hit area and surrounding spacing likely keep it in the "spacing exception". Fix: `padding: 4px 0` on summaries; keep `cursor: pointer`.

### L2 — Controls are 32 px tall
`style.css:50` (base button ≈ 32 px) and `style.css:198` (mobile `min-height: 32px`). This meets WCAG 2.5.8 (24 px) but is under the 44 px (Apple HIG) / 48 px (Material) guidance. Given the dense financial-editor layout, 32 px is a defensible trade-off; if anything gets bumped, make it the destructive `×` (M9) and the footer/layout toggles (`.ui-tools button` ≈ 27 px desktop, `style.css:137`).

### L3 — Heading level skip
`overview.ts:73` — `<h3>Runway</h3>` directly under the shell's `<h1>` (no h2 between). Fix: use `<h2>` for card titles (visually 14 px already via `.card h3`; add a `.card h2` rule or keep the class), or add a visually hidden `<h2>Overview</h2>`. Screen-reader heading navigation currently skips a level on the landing view.

### L4 — Placeholder contrast
`style.css:72` does not style `::placeholder`; the UA value on white is ≈ 4.6:1 in Chrome (borderline pass), but it differs per browser/theme. Add `input::placeholder, textarea::placeholder { color: var(--muted) }` (muted is 5.06:1 on panel, 6.33:1 in dark). Placeholders are not labels — see M4.

### L5 — Autoplay demo ignores reduced motion for content switching
`style.css:130–133` correctly disables the blink cursor and the fade, but `startAutoplay` (`main.ts:388–412`) still type-writes the prompt at 30 ms/char and auto-advances through four views at 1 s / 4.5 s / 8 s / 11.5 s. Demo/recording mode only (`?autoplay`), so low; if it ships in docs, gate it: `matchMedia('(prefers-reduced-motion: reduce)').matches` → render the prompt instantly and advance on click instead. Also note `body.autoplay-waiting #app { opacity: 0 }` makes the whole dashboard invisible but still in the accessibility tree during the demo intro.

### L6 — Runway event-row inputs are unstyled
`style.css:72` styles `.f input, select, .add input` — the bare inputs in `runway.ts:81–83` (`.row` children, no `.f` wrapper) match none of those and fall back to UA font/border/padding, unlike the cap-table editors. Not a WCAG failure on its own, but it means their boundary contrast and target size are browser-dependent, and the view looks inconsistent between the two editors. Fix: style `.row input` with the same rule (`font: inherit; color: var(--text); background: var(--bg); border: 1px solid var(--line-strong); border-radius: 6px; padding: 5px 7px`), or give them `class='f'`-equivalent styling.

### L7 — `document.title` is static
`frontend/app.html:6` sets "FounderKit" once; view changes never update it. Low, but free: update it in `render()` (see M10).

### L8 — Arrow/Home/End handler runs with modifiers held
`main.ts:256–275` does not check `ev.altKey` / `ev.metaKey` / `ev.ctrlKey`; Cmd+← (history back in some hosts) or Ctrl/Alt+← with focus on the nav is swallowed and turned into a tab switch. Add `if (ev.altKey || ev.metaKey || ev.ctrlKey) return;` before `preventDefault()`.

---

## Prioritized fix list

1. **Restore focus across `render()`** (H1) — capture `data-*`/`id` + caret before the `innerHTML` swap and refocus after; add `setStatus()` to stop re-rendering for status text; refocus nav after Enter/click activation; refocus the next row after delete. This one patch converts the app from "keyboard-hostile" to "keyboard-usable" and is independent of everything else.
2. **Make the persistent live region** (H4) — one `role='status'` node outside `#app`, `announce()` on every status change, and compose an import count message. Pairs naturally with step 1 and fixes save/import/error feedback for AT.
3. **Cards as links** (H2) — five-line change in `overview.ts`, plus adding `a:focus-visible` to the existing ring rule. Largest coverage-per-line-of-code win after step 1.
4. **Darken the two light-theme tokens** (H3) — `--ok: #8a5a00`, `--great: #0b7a52`. Single-file, two-line change; verify visually that the amber still reads as "warning" rather than "brown".
5. **Adopt tablist semantics** (M1) — small template change in `components.ts` + `role='tabpanel'` around the view body in both profiles; optionally fold in M10's `<main>` and focus-to-heading while you're editing the shells.
6. **Inline form errors + `aria-invalid` + focus the invalid field** (M3), and make empty numeric input invalid rather than 0; silent Add-investor failure goes here too.
7. **Row context in accessible names** (M2) — per-row `fieldset`/`legend` or appended row numbers; specific delete labels.
8. **Table captions + row headers + name the bar column** (M5); **`tabindex='0'` on scroll regions** (M6).
9. **`--line-strong` for control borders** (M7) and the specifics: delete-target size + undo (M9), summary padding (L1), `::placeholder` token (L4), Enter-to-submit on the add form (M4), hover-only info moved to visible/`sr-only` text (M8).
10. **Cleanups** (L3, L5, L6, L7, L8): heading level, reduced-motion gating of autoplay, `.row input` styling, `document.title`, modifier-key check.

**Suggested sequence:** 1 → 2 → 3 → 4 as one focused pass (all four are small, touch different files, and together remove every "High"); then 5–8 as a second pass; 9–10 as cleanup. Steps 1–4 each have an independently testable acceptance check (Tab through the Runway assumptions without losing focus; VoiceOver hears "Saved" / "Imported 12 shareholders"; Tab reaches a card and Enter opens it; axe/contrast check passes on pipeline cards in light mode).
